// @vitest-environment jsdom

import { QueryClient, QueryClientProvider, onlineManager, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { initialUser, WeeklySummaryLimitError, WEEKLY_LIMIT_MESSAGE, WEEKLY_EMPTY_MESSAGE } from '@eiyu/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  useEiyu: vi.fn(),
  useSession: vi.fn(),
  fetchWeeklyReview: vi.fn(),
  generateWeeklySummaryNow: vi.fn(),
  fetchWeeklyReviewAllowance: vi.fn(),
  fetchProcessingAccess: vi.fn(),
  fetchSavedWeeklySummary: vi.fn(),
  fetchMailboxStatus: vi.fn(async (): Promise<{ userId: string; version: number; verified: boolean; challenge?: { id: string; expiresAt: string; resendAfter: number } | null }> => ({ userId: 'user-1', version: 1, verified: false })),
  sendMailboxCode: vi.fn(),
  verifyMailboxCode: vi.fn(),
  setProcessingConsent: vi.fn(),
  listeners: new Set<() => void>(),
  fireAccessChanged() { store.listeners.forEach(listener => listener()); },
}));

vi.mock('../../store/eiyu-store', () => ({ useEiyu: store.useEiyu }));
vi.mock('../../store/session-context', () => ({ useSession: store.useSession }));
vi.mock('../WebHeatmap', () => ({ default: () => <div data-testid="heatmap" /> }));
vi.mock('recharts', () => ({
  RadarChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Radar: () => <div />,
  PolarGrid: () => <div />,
  PolarAngleAxis: () => <div />,
  PolarRadiusAxis: () => <div />,
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Tooltip: () => <div />,
}));
vi.mock('@eiyu/shared', async importActual => {
  const actual = await importActual<typeof import('@eiyu/shared')>();
  return {
    ...actual,
    fetchWeeklyReview: store.fetchWeeklyReview,
    generateWeeklySummaryNow: store.generateWeeklySummaryNow,
    fetchWeeklyReviewAllowance: store.fetchWeeklyReviewAllowance,
    fetchProcessingAccess: store.fetchProcessingAccess,
    fetchSavedWeeklySummary: store.fetchSavedWeeklySummary,
    setProcessingConsent: store.setProcessingConsent,
    subscribeProcessingAccessChanges: (listener: () => void) => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; },
    fetchMailboxStatus: store.fetchMailboxStatus,
    sendMailboxCode: store.sendMailboxCode,
    verifyMailboxCode: store.verifyMailboxCode,
  };
});

import WebStatus from '../WebStatus';

// What the server reports: two reviews a week, the count resets on the next Monday.
function allowance(used: number) {
  return { limit: 2, used, remaining: 2 - used, weekStart: '2026-09-07', resetsOn: '2026-09-14' };
}
const COUNT_LINE = (used: number) => `${used} of 2 used this week · resets Monday, Sep 14`;
const GENERATE = { name: 'Generate weekly review' };
const REGENERATE = { name: 'Regenerate weekly review' };

const NEEDS_AI_BOXES = 'Weekly review needs the 18+ box, the AI agreement and a verified email. Turn it on from the Status page.';
afterEach(() => { cleanup(); focusManager.setFocused(undefined); store.listeners.clear(); });

function renderStatus(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={queryClient}>
      <WebStatus darkMode />
    </QueryClientProvider>
  );
}

const weeklyData = [
  { dateKey: '2026-12-25', day: 'Fri', STR: 1, INT: 0, DEX: 0, WIS: 0, CHA: 0 },
  { dateKey: '2026-12-26', day: 'Sat', STR: 0, INT: 3, DEX: 0, WIS: 0, CHA: 0 },
  { dateKey: '2026-12-27', day: 'Sun', STR: 0, INT: 0, DEX: 4, WIS: 0, CHA: 0 },
  { dateKey: '2026-12-28', day: 'Mon', STR: 0, INT: 0, DEX: 0, WIS: 10, CHA: 0 },
  { dateKey: '2026-12-29', day: 'Tue', STR: 0, INT: 0, DEX: 0, WIS: 0, CHA: 1 },
  { dateKey: '2026-12-30', day: 'Wed', STR: 0, INT: 0, DEX: 0, WIS: 0, CHA: 2 },
  { dateKey: '2026-12-31', day: 'Thu', STR: 0, INT: 0, DEX: 0, WIS: 0, CHA: 0 },
];

describe('web Status weekly review', () => {
  it('does not invoke generation on mount or refocus without AI consent and permits saved reading', async () => {
    store.fetchProcessingAccess.mockResolvedValue({...await store.fetchProcessingAccess(), aiConsent: false, canGenerateDebrief: false});
    store.fetchSavedWeeklySummary.mockResolvedValue('Saved history after withdrawal.');
    renderStatus(); await userEvent.setup().click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
    await screen.findByText('Saved history after withdrawal.');
    await act(async () => {focusManager.setFocused(false); focusManager.setFocused(true);});
    await waitFor(() => expect(store.fetchSavedWeeklySummary).toHaveBeenCalledTimes(2));
    expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    expect(store.fetchWeeklyReviewAllowance).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: 'Regenerate weekly review'})).toBeDisabled();
  });
  async function mailboxDraft() {
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error('Verify your email to access your weekly debrief.'));
    const interaction = userEvent.setup(); renderStatus();
    await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
    await interaction.click(await screen.findByRole('button', {name: 'Send verification email'}));
    // From here the server holds the code that was just sent, so later status reads report it (as the real one does).
    store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: false, challenge: {id: 'challenge', expiresAt: '2026-11-08T12:10:00+00:00', resendAfter: 50}});
    await interaction.type(await screen.findByLabelText('Verification code'), '12345678');
    return interaction;
  }
  it('keeps the pending mailbox draft while returning from another tab rechecks eligibility', async () => {
    await mailboxDraft();
    let reject!: (reason: Error) => void;
    store.fetchSavedWeeklySummary.mockReturnValue(new Promise<string>((_resolve, fail) => { reject = fail; }));
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await waitFor(() => expect(store.fetchSavedWeeklySummary).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Verification code')).toHaveValue('12345678');
    await act(async () => { reject(new Error('Verify your email to access your weekly debrief.')); });
    expect(await screen.findByLabelText('Verification code')).toHaveValue('12345678');
    expect(store.sendMailboxCode).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('A cached weekly reading.')).not.toBeInTheDocument();
  });
  it('keeps the code box when the tab regains focus while the code request is still in flight', async () => {
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error('Verify your email to access your weekly debrief.'));
    let sent!: (value: {challengeId: string; retryAfter: number}) => void;
    store.sendMailboxCode.mockReturnValueOnce(new Promise(resolve => { sent = resolve; }));
    const interaction = userEvent.setup(); renderStatus();
    await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
    await interaction.click(await screen.findByRole('button', {name: 'Send verification email'}));
    await waitFor(() => expect(store.sendMailboxCode).toHaveBeenCalledTimes(1));
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await waitFor(() => expect(store.fetchSavedWeeklySummary).toHaveBeenCalledTimes(2));
    await act(async () => { sent({challengeId: 'challenge', retryAfter: 60}); });
    expect(await screen.findByLabelText('Verification code')).toBeEnabled();
    expect(store.sendMailboxCode).toHaveBeenCalledTimes(1);
  });
  it('clears the pending draft after returning to a changed mailbox version', async () => {
    await mailboxDraft();
    store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 2, verified: false});
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await waitFor(() => expect(store.fetchMailboxStatus).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByLabelText('Verification code')).not.toBeInTheDocument());
  });
  it('shows a successful debrief after proof without repeated completion refetches', async () => {
    const interaction = await mailboxDraft();
    store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: true});
    store.fetchSavedWeeklySummary.mockResolvedValue('Verified summary after mailbox proof.');
    await interaction.click(screen.getByRole('button', {name: 'Verify code'}));
    expect(await screen.findByText('Verified summary after mailbox proof.')).toBeInTheDocument();
    expect(store.fetchSavedWeeklySummary).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText('Verification code')).not.toBeInTheDocument();
  });
  it('removes mailbox entry when the foreground check says the AI boxes are needed', async () => {
    await mailboxDraft();
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error(NEEDS_AI_BOXES));
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await screen.findByText(/Weekly review needs the 18\+ box/);
    expect(screen.queryByLabelText('Verification code')).not.toBeInTheDocument();
    expect(screen.getByRole('table', {name: /weekly activity/i})).toBeInTheDocument();
  });
  describe('the review is shown in full', () => {
    const first = `${'You kept Run going on Monday and Wednesday. '.repeat(10)}END-ONE`;
    const second = `${'Next week, try one short walk on Friday. '.repeat(10)}END-TWO`;
    const open = async () => { renderStatus(); await userEvent.setup().click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' })); };

    it('shows two long paragraphs as two paragraphs, with nothing cut and no READ MORE', async () => {
      expect(first.length + second.length).toBeGreaterThan(800);
      store.fetchSavedWeeklySummary.mockResolvedValue(`${first}

${second}`);
      await open();
      const one = await screen.findByTestId('weekly-summary-paragraph-0');
      expect(one.tagName).toBe('P');
      expect(one.textContent).toBe(first);
      expect(screen.getByTestId('weekly-summary-paragraph-1').textContent).toBe(second);
      expect(screen.queryByTestId('weekly-summary-paragraph-2')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /read more|show less/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/…/)).not.toBeInTheDocument();
    });
    it('shows one long paragraph in full', async () => {
      const long = `${'A long reflective sentence. '.repeat(40)}END`;
      store.fetchSavedWeeklySummary.mockResolvedValue(long);
      await open();
      expect((await screen.findByTestId('weekly-summary-paragraph-0')).textContent).toBe(long);
      expect(screen.queryByTestId('weekly-summary-paragraph-1')).not.toBeInTheDocument();
    });
    it('shows text that looks like markup as plain text', async () => {
      store.fetchSavedWeeklySummary.mockResolvedValue('<b>Bold</b> & "quotes"');
      await open();
      const paragraph = await screen.findByTestId('weekly-summary-paragraph-0');
      expect(paragraph.textContent).toBe('<b>Bold</b> & "quotes"');
      expect(paragraph.querySelector('b')).toBeNull();
    });
    it('shows no review paragraph when there is no review yet', async () => {
      store.fetchSavedWeeklySummary.mockResolvedValue(null);
      await open();
      await screen.findByText(WEEKLY_EMPTY_MESSAGE);
      expect(screen.queryByTestId('weekly-summary-paragraph-0')).not.toBeInTheDocument();
    });
  });
  it('hides an old cached debrief while offline validation is paused', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['weeklySummary', 'user-1'], 'Offline private content');
    onlineManager.setOnline(false);
    try {
      renderStatus(queryClient);
      await userEvent.setup().click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
      expect(screen.queryByText('Offline private content')).not.toBeInTheDocument();
    } finally { cleanup(); onlineManager.setOnline(true); }
  });
  it('discards a regeneration that completes after eligibility invalidation', async () => {
    let resolve!: (value: string) => void;
    store.generateWeeklySummaryNow.mockReturnValue(new Promise<string>(done => { resolve = done; }));
    const user = userEvent.setup(); renderStatus(); await user.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    await screen.findByText('A cached weekly reading.');
    await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
    await user.click(screen.getByRole('button', REGENERATE));
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error(NEEDS_AI_BOXES)); store.fireAccessChanged();
    await waitFor(() => expect(screen.queryByText('A cached weekly reading.')).not.toBeInTheDocument());
    resolve('Late private content');
    // The review is gone after the invalidation, so the button reads Generate, and it must not be stuck on GENERATING.
    await waitFor(() => expect(screen.getByRole('button', { name: /^(Re)?generate weekly review$/i })).not.toHaveTextContent('GENERATING'));
    expect(screen.queryByText('Late private content')).not.toBeInTheDocument();
  });
  it('offers verification without hiding weekly quest activity', async () => {
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error('Verify your email to access your weekly debrief.'));
    const interaction = userEvent.setup(); renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByRole('button', { name: 'Send verification email' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /weekly activity/i })).toBeInTheDocument();
    expect(screen.queryByText('A cached weekly reading.')).not.toBeInTheDocument();
  });
  it('hides a previously loaded AI summary after the AI permission changes while keeping the weekly review', async () => {
    const interaction = userEvent.setup(); renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByText('A cached weekly reading.')).toBeInTheDocument();
    store.fetchSavedWeeklySummary.mockRejectedValue(new Error(NEEDS_AI_BOXES));
    store.fireAccessChanged();
    await waitFor(() => expect(screen.queryByText('A cached weekly reading.')).not.toBeInTheDocument());
    expect(screen.getByRole('table', { name: /weekly activity/i })).toBeInTheDocument();
  });
  beforeEach(() => {
    store.useEiyu.mockReturnValue({ user: { ...initialUser, rank: 'E', timeZone: 'America/Los_Angeles' } });
    store.useSession.mockReturnValue({ user: { id: 'user-1' } });
    store.fetchWeeklyReview.mockReset().mockResolvedValue(weeklyData);
    store.fetchSavedWeeklySummary.mockReset().mockResolvedValue('A cached weekly reading.');
    store.generateWeeklySummaryNow.mockReset().mockResolvedValue('A regenerated weekly reading.');
    store.fetchWeeklyReviewAllowance.mockReset().mockResolvedValue(allowance(1));
    store.fetchProcessingAccess.mockReset().mockResolvedValue({contractVersion: 1, userId: 'user-1', ageVersion: 1, consentVersion: 1, authorityVersion: 0, mailboxVersion: 1,
      ageEligible: true, ageConsent: true, aiConsent: true, canReadDebrief: true, canGenerateDebrief: true, authorityState: 'not-required'});
    store.setProcessingConsent.mockReset();
    store.fetchMailboxStatus.mockReset().mockResolvedValue({userId: 'user-1', version: 1, verified: false});
    store.sendMailboxCode.mockReset().mockResolvedValue({challengeId: 'challenge', retryAfter: 60});
    store.verifyMailboxCode.mockReset().mockResolvedValue({userId: 'user-1', version: 1, verified: true});
  });

  it('keeps exact values visible in the weekly table and allows a bounded retry', async () => {
    const interaction = userEvent.setup();
    renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));

    expect(await screen.findByRole('table', { name: /weekly activity/i })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /WIS.*December 28, 2026.*10/i })).toHaveTextContent('10');
    expect(screen.getAllByRole('columnheader')).toHaveLength(8);

    store.fetchWeeklyReview.mockRejectedValueOnce(new Error('offline'));
    await interaction.click(screen.getByRole('tab', { name: 'STATS' }));
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("The System couldn't read this week's data.");
    store.fetchWeeklyReview.mockResolvedValueOnce(weeklyData);
    await interaction.click(screen.getByRole('button', { name: 'RETRY' }));
    await waitFor(() => expect(screen.getByRole('table', { name: /weekly activity/i })).toBeInTheDocument());
  });

  // What the app really receives: generateWeeklySummaryNow turns the proxy's refusal into the typed error, and the proxy body
  // carries the stable code. Either way it reads as the plain-words Monday message. Wording of the server never decides it.
  it.each([
    ['the typed limit error', () => new WeeklySummaryLimitError()],
    ['an error carrying the weekly limit code', () => Object.assign(new Error('You have used both weekly reviews for this week.'), { code: 'weekly-summary-limit' })],
  ])('says more reviews come on Monday for %s', async (_label, makeError) => {
    const interaction = userEvent.setup();
    renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByText('A cached weekly reading.')).toBeInTheDocument();
    store.generateWeeklySummaryNow.mockRejectedValueOnce(makeError());

    await interaction.click(await screen.findByRole('button', REGENERATE));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(WEEKLY_LIMIT_MESSAGE);
    expect(alert).toHaveTextContent('more on Monday');
    expect(alert).not.toHaveTextContent(/tomorrow|today/i);
    expect(screen.getByText('A cached weekly reading.')).toBeInTheDocument();
  });

  it('does not treat the old daily-limit database text as the weekly limit', async () => {
    const interaction = userEvent.setup();
    renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByText('A cached weekly reading.')).toBeInTheDocument();
    store.generateWeeklySummaryNow.mockRejectedValueOnce(Object.assign(new Error('daily summary regeneration limit reached'), { code: 'P0001' }));

    await interaction.click(await screen.findByRole('button', REGENERATE));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('daily summary regeneration limit reached');
    expect(alert).not.toHaveTextContent('more on Monday');
  });

  it('does not call a different P0001 refusal the weekly limit', async () => {
    const interaction = userEvent.setup();
    renderStatus();
    await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
    expect(await screen.findByText('A cached weekly reading.')).toBeInTheDocument();
    store.generateWeeklySummaryNow.mockRejectedValueOnce(Object.assign(new Error('requested week is not the current account week'), { code: 'P0001' }));

    await interaction.click(await screen.findByRole('button', REGENERATE));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('requested week is not the current account week');
    expect(alert).not.toHaveTextContent('more on Monday');
  });
  describe('the Turn on AI weekly review card', () => {
    const off = {contractVersion: 1, userId: 'user-1', ageVersion: 1, consentVersion: 1, authorityVersion: 0, mailboxVersion: 1,
      ageEligible: false, ageConsent: false, aiConsent: false, canReadDebrief: false, canGenerateDebrief: false, authorityState: 'not-required'};
    const afterAge = {...off, ageEligible: true, ageConsent: true, ageVersion: 2};
    const afterAi = {...afterAge, aiConsent: true, canReadDebrief: true, canGenerateDebrief: true, consentVersion: 2};
    it('is not shown when both boxes are already on', async () => {
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      await screen.findByText('A cached weekly reading.');
      expect(screen.queryByRole('heading', {name: 'Turn on AI weekly review'})).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });
    it('is shown with both boxes when AI is off, and the old "AI permission is off" line and archive error stay away', async () => {
      store.fetchProcessingAccess.mockResolvedValue(off);
      store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: true});
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      expect(await screen.findByRole('heading', {name: 'Turn on AI weekly review'})).toBeInTheDocument();
      expect(screen.getByRole('checkbox', {name: /I'm 18 or older/i})).not.toBeChecked();
      expect(screen.getByRole('checkbox', {name: /Groq/})).not.toBeChecked();
      expect(screen.queryByText(/couldn.t reach the archive/)).not.toBeInTheDocument();
      expect(store.fetchSavedWeeklySummary).not.toHaveBeenCalled();
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });
    it('shows exactly one email verification box when AI is off and the email is unverified', async () => {
      store.fetchProcessingAccess.mockResolvedValue(off);
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      await screen.findByRole('heading', {name: 'Turn on AI weekly review'});
      expect(await screen.findAllByRole('button', {name: 'Send verification email'})).toHaveLength(1);
      expect(screen.getAllByRole('button', {name: 'Check verification status'})).toHaveLength(1);
    });
    it('shows the card above saved history when AI was turned off but reading is still allowed', async () => {
      store.fetchProcessingAccess.mockResolvedValue({...afterAge, canReadDebrief: true});
      store.fetchSavedWeeklySummary.mockResolvedValue('Saved history after withdrawal.');
      store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: true});
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      await screen.findByText('Saved history after withdrawal.');
      expect(screen.getByRole('heading', {name: 'Turn on AI weekly review'})).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', {name: /I'm 18 or older/i})).not.toBeInTheDocument();
      expect(screen.getByRole('checkbox', {name: /Groq/})).not.toBeChecked();
    });
    it('keeps the card and the ticked AI box on screen between the two saves', async () => {
      let server: typeof off = off, release!: (value: typeof afterAi) => void;
      store.fetchProcessingAccess.mockImplementation(async () => server);
      store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: true});
      store.setProcessingConsent.mockImplementationOnce(async () => { server = afterAge; store.fireAccessChanged(); return afterAge; })
        .mockImplementationOnce(() => new Promise(resolve => { release = value => { server = value; store.fireAccessChanged(); resolve(value); }; }));
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      await interaction.click(await screen.findByRole('checkbox', {name: /I'm 18 or older/i}));
      await interaction.click(screen.getByRole('checkbox', {name: /Groq/}));
      await interaction.click(await screen.findByRole('button', {name: 'Turn on'}));
      await waitFor(() => expect(store.setProcessingConsent).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByRole('checkbox', {name: /I'm 18 or older/i})).not.toBeInTheDocument());
      expect(screen.getByRole('checkbox', {name: /Groq/})).toBeChecked();
      expect(screen.getByRole('heading', {name: 'Turn on AI weekly review'})).toBeInTheDocument();
      await act(async () => { release(afterAi); });
    });
    it('finishes both saves and then only reads: it offers Generate and writes nothing by itself', async () => {
      let server: typeof off = off;
      store.fetchProcessingAccess.mockImplementation(async () => server);
      store.fetchMailboxStatus.mockResolvedValue({userId: 'user-1', version: 1, verified: true});
      // The real setProcessingConsent tells every listener before it returns; so does this stand-in.
      store.setProcessingConsent.mockImplementation(async (purpose: string) => {
        server = purpose === 'age-screening' ? afterAge : afterAi; store.fireAccessChanged();
        return server;
      });
      store.fetchSavedWeeklySummary.mockResolvedValue(null);
      const interaction = userEvent.setup(); renderStatus();
      await interaction.click(screen.getByRole('tab', {name: 'WEEKLY REVIEW'}));
      await interaction.click(await screen.findByRole('checkbox', {name: /I'm 18 or older/i}));
      await interaction.click(screen.getByRole('checkbox', {name: /Groq/}));
      await interaction.click(await screen.findByRole('button', {name: 'Turn on'}));
      expect(await screen.findByText(WEEKLY_EMPTY_MESSAGE)).toBeInTheDocument();
      expect(await screen.findByRole('button', GENERATE)).toBeEnabled();
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
      expect(store.setProcessingConsent).toHaveBeenCalledTimes(2);
      expect(store.setProcessingConsent).toHaveBeenNthCalledWith(2, 'weekly-debrief', true, '2026-11-09-ai-notice-v3', afterAge);
      expect(screen.queryByRole('heading', {name: 'Turn on AI weekly review'})).not.toBeInTheDocument();
    });
  });

  describe('the Generate button and the weekly count', () => {
    async function openWeekly() {
      const interaction = userEvent.setup();
      renderStatus();
      await interaction.click(screen.getByRole('tab', { name: 'WEEKLY REVIEW' }));
      return interaction;
    }

    it('only reads when Status opens: it never generates, and it reads the saved review and the count', async () => {
      await openWeekly();
      expect(await screen.findByText('A cached weekly reading.')).toBeInTheDocument();
      expect(await screen.findByText(COUNT_LINE(1))).toBeInTheDocument();
      expect(store.fetchSavedWeeklySummary).toHaveBeenCalledWith('user-1', 'America/Los_Angeles');
      expect(store.fetchWeeklyReviewAllowance).toHaveBeenCalledTimes(1);
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });

    it('does not generate after a refocus either', async () => {
      await openWeekly();
      await screen.findByText('A cached weekly reading.');
      await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
      await waitFor(() => expect(store.fetchSavedWeeklySummary.mock.calls.length).toBeGreaterThanOrEqual(2));
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });

    it('shows a short empty line and a GENERATE REVIEW button when there is no review yet', async () => {
      store.fetchSavedWeeklySummary.mockResolvedValue(null);
      await openWeekly();
      expect(await screen.findByText(WEEKLY_EMPTY_MESSAGE)).toBeInTheDocument();
      const button = await screen.findByRole('button', GENERATE);
      expect(button).toHaveTextContent('GENERATE REVIEW');
      await waitFor(() => expect(button).toBeEnabled());
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });

    it('labels the button REGENERATE once there is a review', async () => {
      await openWeekly();
      const button = await screen.findByRole('button', REGENERATE);
      expect(button).toHaveTextContent('REGENERATE');
      expect(screen.queryByText(WEEKLY_EMPTY_MESSAGE)).not.toBeInTheDocument();
    });

    it('generates exactly once on a tap, shows the new text and re-reads the count', async () => {
      store.fetchSavedWeeklySummary.mockResolvedValue(null);
      const interaction = await openWeekly();
      await screen.findByText(COUNT_LINE(1));
      store.fetchWeeklyReviewAllowance.mockResolvedValue(allowance(2));
      store.generateWeeklySummaryNow.mockResolvedValue('The week in two paragraphs.');
      await waitFor(() => expect(screen.getByRole('button', GENERATE)).toBeEnabled());

      await interaction.click(screen.getByRole('button', GENERATE));

      expect(await screen.findByText('The week in two paragraphs.')).toBeInTheDocument();
      expect(store.generateWeeklySummaryNow).toHaveBeenCalledTimes(1);
      expect(store.generateWeeklySummaryNow).toHaveBeenCalledWith('user-1', 'America/Los_Angeles');
      await waitFor(() => expect(store.fetchWeeklyReviewAllowance).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(COUNT_LINE(2))).toBeInTheDocument();
      expect(screen.queryByText(WEEKLY_EMPTY_MESSAGE)).not.toBeInTheDocument();
    });

    it('ignores a second tap while a generation is running and disables the button', async () => {
      let finish!: (value: string) => void;
      store.generateWeeklySummaryNow.mockReturnValue(new Promise<string>(done => { finish = done; }));
      const interaction = await openWeekly();
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());

      const button = screen.getByRole('button', REGENERATE);
      await interaction.click(button);
      await interaction.click(button);
      fireEvent.click(button);

      expect(store.generateWeeklySummaryNow).toHaveBeenCalledTimes(1);
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent('GENERATING');
      await act(async () => { finish('Done.'); });
      expect(await screen.findByText('Done.')).toBeInTheDocument();
      expect(store.generateWeeklySummaryNow).toHaveBeenCalledTimes(1);
    });

    it.each([0, 1, 2])('shows "%i of 2 used this week" with the reset day', async used => {
      store.fetchWeeklyReviewAllowance.mockResolvedValue(allowance(used));
      await openWeekly();
      expect(await screen.findByText(COUNT_LINE(used))).toBeInTheDocument();
    });

    it('is disabled at 2 of 2 and says why, but still shows the saved review', async () => {
      store.fetchWeeklyReviewAllowance.mockResolvedValue(allowance(2));
      await openWeekly();
      expect(await screen.findByText(COUNT_LINE(2))).toBeInTheDocument();
      expect(screen.getByText(WEEKLY_LIMIT_MESSAGE)).toBeInTheDocument();
      expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
      expect(screen.getByText('A cached weekly reading.')).toBeInTheDocument();
    });

    it('does not show the limit message while a review is still left', async () => {
      await openWeekly();
      await screen.findByText(COUNT_LINE(1));
      expect(screen.queryByText(WEEKLY_LIMIT_MESSAGE)).not.toBeInTheDocument();
    });

    it('keeps the button off until the count has loaded', async () => {
      store.fetchWeeklyReviewAllowance.mockReturnValue(new Promise(() => {}));
      await openWeekly();
      await screen.findByText('A cached weekly reading.');
      expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
      expect(screen.queryByText(/used this week/)).not.toBeInTheDocument();
    });

    it('shows no made-up number and keeps the button off when the count cannot be read', async () => {
      store.fetchWeeklyReviewAllowance.mockRejectedValue(new Error('Could not read your weekly review count. Try again in a moment.'));
      await openWeekly();
      expect(await screen.findByText(/Could not read your weekly review count/)).toBeInTheDocument();
      expect(screen.queryByText(/of 2 used this week/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });

    it('can read the count again from a RETRY button', async () => {
      store.fetchWeeklyReviewAllowance.mockRejectedValueOnce(new Error('offline'));
      const interaction = await openWeekly();
      await screen.findByText(/offline/);
      await interaction.click(screen.getByRole('button', { name: 'Retry weekly review count' }));
      expect(await screen.findByText(COUNT_LINE(1))).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
    });

    it('re-reads the count when the server refuses with the weekly limit, and then disables the button', async () => {
      const interaction = await openWeekly();
      await screen.findByText(COUNT_LINE(1));
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
      // Another device used the last one: the first read was stale.
      store.fetchWeeklyReviewAllowance.mockResolvedValue(allowance(2));
      store.generateWeeklySummaryNow.mockRejectedValueOnce(new WeeklySummaryLimitError());

      await interaction.click(screen.getByRole('button', REGENERATE));

      expect(await screen.findByRole('alert')).toHaveTextContent(WEEKLY_LIMIT_MESSAGE);
      await waitFor(() => expect(store.fetchWeeklyReviewAllowance).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(COUNT_LINE(2))).toBeInTheDocument();
      expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
      expect(screen.getByText('A cached weekly reading.')).toBeInTheDocument();
    });

    it('shows a failure as it is, keeps the old review, and re-reads the count (the server gave the try back)', async () => {
      const interaction = await openWeekly();
      await screen.findByText(COUNT_LINE(1));
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
      store.generateWeeklySummaryNow.mockRejectedValueOnce(new Error('model unavailable'));

      await interaction.click(screen.getByRole('button', REGENERATE));

      expect(await screen.findByRole('alert')).toHaveTextContent('model unavailable');
      await waitFor(() => expect(store.fetchWeeklyReviewAllowance).toHaveBeenCalledTimes(2));
      expect(screen.getByText('A cached weekly reading.')).toBeInTheDocument();
      expect(await screen.findByText(COUNT_LINE(1))).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
    });

    it('clears an old error when the next attempt starts', async () => {
      const interaction = await openWeekly();
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
      store.generateWeeklySummaryNow.mockRejectedValueOnce(new Error('model unavailable'));
      await interaction.click(screen.getByRole('button', REGENERATE));
      await screen.findByText('model unavailable');
      await waitFor(() => expect(screen.getByRole('button', REGENERATE)).toBeEnabled());
      await interaction.click(screen.getByRole('button', REGENERATE));
      expect(await screen.findByText('A regenerated weekly reading.')).toBeInTheDocument();
      expect(screen.queryByText('model unavailable')).not.toBeInTheDocument();
    });

    it('has no way to generate without AI permission, and does not read a count for it', async () => {
      store.fetchProcessingAccess.mockResolvedValue({ contractVersion: 1, userId: 'user-1', ageVersion: 1, consentVersion: 1, authorityVersion: 0, mailboxVersion: 1,
        ageEligible: true, ageConsent: true, aiConsent: false, canReadDebrief: true, canGenerateDebrief: false, authorityState: 'not-required' });
      await openWeekly();
      await screen.findByText('A cached weekly reading.');
      expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
      expect(store.fetchWeeklyReviewAllowance).not.toHaveBeenCalled();
      expect(store.generateWeeklySummaryNow).not.toHaveBeenCalled();
    });
  });
});
