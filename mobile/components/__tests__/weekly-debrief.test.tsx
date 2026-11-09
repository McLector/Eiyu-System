import {act, screen, userEvent, waitFor} from '@testing-library/react-native';
import {AppState} from 'react-native';
import {WEEKLY_EMPTY_MESSAGE, WEEKLY_LIMIT_MESSAGE, WeeklySummaryLimitError} from '@eiyu/shared';
import {renderWithTheme} from '../ui/test-theme';
import {WeeklyDebrief} from '../status/weekly-debrief';

const mockGenerate = jest.fn();
const mockAllowance = jest.fn();
const mockStatus = jest.fn();
const mockAccess = jest.fn();
const mockSaved = jest.fn();
const mockSetConsent = jest.fn();
const mockListeners = new Set<() => void>();
const fireAccessChanged = () => mockListeners.forEach(listener => listener());
jest.mock('@eiyu/shared', () => ({
  ...jest.requireActual('@eiyu/shared'),
  generateWeeklySummaryNow: (...args: unknown[]) => mockGenerate(...args),
  fetchWeeklyReviewAllowance: () => mockAllowance(),
  fetchMailboxStatus: () => mockStatus(),
  fetchProcessingAccess: () => mockAccess(),
  fetchSavedWeeklySummary: (...args: unknown[]) => mockSaved(...args),
  setProcessingConsent: (...args: unknown[]) => mockSetConsent(...args),
  subscribeProcessingAccessChanges: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; },
  subscribeMailboxChanges: () => () => {},
}));

const off = {contractVersion: 1, userId: 'owner', ageVersion: 1, consentVersion: 1, authorityVersion: 0, mailboxVersion: 1,
  ageEligible: false, ageConsent: false, aiConsent: false, canReadDebrief: false, canGenerateDebrief: false, authorityState: 'not-required'};
const afterAge = {...off, ageEligible: true, ageConsent: true, ageVersion: 2};
const afterAi = {...afterAge, aiConsent: true, canReadDebrief: true, canGenerateDebrief: true, consentVersion: 2};
const ADULT = {name: /I'm 18 or older/i};
const AI = {name: /Groq/};
const GENERATE = {name: 'Generate weekly review'};
const REGENERATE = {name: 'Regenerate weekly review'};

// What the server reports: two reviews a week, the count resets on the next Monday.
const allowance = (used: number) => ({limit: 2, used, remaining: 2 - used, weekStart: '2026-09-07', resetsOn: '2026-09-14'});
const COUNT_LINE = (used: number) => `${used} of 2 used this week · resets Monday, Sep 14`;

beforeEach(() => {
  jest.clearAllMocks();
  mockListeners.clear();
  mockAccess.mockReset().mockResolvedValue(afterAi);
  mockSaved.mockReset().mockResolvedValue('A cached weekly reading.');
  mockGenerate.mockReset().mockResolvedValue('A regenerated weekly reading.');
  mockAllowance.mockReset().mockResolvedValue(allowance(1));
  mockSetConsent.mockReset();
  mockStatus.mockReset().mockResolvedValue({userId: 'owner', version: 1, verified: true, challenge: null});
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({remove: jest.fn()}));
});
afterEach(() => jest.restoreAllMocks());

const open = () => renderWithTheme(<WeeklyDebrief userId="owner" timeZone="Asia/Manila"/>);
const ready = async (label = REGENERATE) => {
  await screen.findByRole('button', label);
  await waitFor(() => expect(screen.getByRole('button', label)).toBeEnabled());
};

describe('the Turn on AI weekly review card on Status', () => {
  it('is not shown when both boxes are already on', async () => {
    await open();
    expect(await screen.findByTestId('weekly-summary-content')).toHaveTextContent('A cached weekly reading.');
    expect(screen.queryByText('Turn on AI weekly review')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('is shown with both boxes when AI is off, without the archive error or the old off line', async () => {
    mockAccess.mockResolvedValue(off);
    await open();
    expect(await screen.findByText('Turn on AI weekly review')).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', ADULT)).not.toBeChecked();
    expect(screen.getByRole('checkbox', AI)).not.toBeChecked();
    expect(screen.queryByText(/couldn.t reach the archive/)).toBeNull();
    expect(screen.queryByText(/AI permission is off/)).toBeNull();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('shows exactly one email verification box when AI is off and the email is unverified', async () => {
    mockAccess.mockResolvedValue(off);
    mockStatus.mockResolvedValue({userId: 'owner', version: 1, verified: false, challenge: null});
    await open();
    await screen.findByText('Turn on AI weekly review');
    expect(await screen.findAllByRole('button', {name: 'Send verification email'})).toHaveLength(1);
    expect(screen.getAllByRole('button', {name: 'Check verification status'})).toHaveLength(1);
  });

  it('shows the card above saved history when AI was turned off but reading is still allowed', async () => {
    mockAccess.mockResolvedValue({...afterAge, canReadDebrief: true});
    mockSaved.mockResolvedValue('Saved history after withdrawal.');
    await open();
    expect(await screen.findByTestId('weekly-summary-content')).toHaveTextContent('Saved history after withdrawal.');
    expect(screen.getByText('Turn on AI weekly review')).toBeOnTheScreen();
    expect(screen.queryByRole('checkbox', ADULT)).toBeNull();
    expect(screen.getByRole('checkbox', AI)).not.toBeChecked();
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(mockAllowance).not.toHaveBeenCalled();
  });

  it('keeps the card and the ticked AI box on screen between the two saves', async () => {
    let server: typeof off = off, release!: (value: typeof afterAi) => void;
    mockAccess.mockImplementation(async () => server);
    // The real setProcessingConsent tells every listener before it returns; so does this stand-in.
    mockSetConsent
      .mockImplementationOnce(async () => { server = afterAge; fireAccessChanged(); return afterAge; })
      .mockImplementationOnce(() => new Promise(resolve => { release = value => { server = value; fireAccessChanged(); resolve(value); }; }));
    const user = userEvent.setup();
    await open();
    await user.press(await screen.findByRole('checkbox', ADULT));
    await user.press(screen.getByRole('checkbox', AI));
    await user.press(await screen.findByRole('button', {name: 'Turn on'}));
    await waitFor(() => expect(mockSetConsent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('checkbox', ADULT)).toBeNull());
    expect(screen.getByRole('checkbox', AI)).toBeChecked();
    expect(screen.getByText('Turn on AI weekly review')).toBeOnTheScreen();
    await act(async () => { release(afterAi); });
  });

  it('finishes both saves and then only reads: it offers Generate and writes nothing by itself', async () => {
    let server: typeof off = off;
    mockAccess.mockImplementation(async () => server);
    mockSetConsent.mockImplementation(async (purpose: string) => {
      server = purpose === 'age-screening' ? afterAge : afterAi; fireAccessChanged();
      return server;
    });
    mockSaved.mockResolvedValue(null);
    const user = userEvent.setup();
    await open();
    await user.press(await screen.findByRole('checkbox', ADULT));
    await user.press(screen.getByRole('checkbox', AI));
    await user.press(await screen.findByRole('button', {name: 'Turn on'}));
    expect(await screen.findByText(WEEKLY_EMPTY_MESSAGE)).toBeOnTheScreen();
    await ready(GENERATE);
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockSetConsent).toHaveBeenCalledTimes(2);
    expect(mockSetConsent).toHaveBeenNthCalledWith(2, 'weekly-debrief', true, '2026-11-08-weekly-debrief-v2', afterAge);
    expect(screen.queryByText('Turn on AI weekly review')).toBeNull();
  });
});

describe('the Generate button and the weekly count', () => {
  it('only reads when Status opens: it never generates, and it reads the saved review and the count', async () => {
    await open();
    expect(await screen.findByTestId('weekly-summary-content')).toHaveTextContent('A cached weekly reading.');
    expect(await screen.findByText(COUNT_LINE(1))).toBeOnTheScreen();
    expect(mockSaved).toHaveBeenCalledWith('owner', 'Asia/Manila');
    expect(mockAllowance).toHaveBeenCalledTimes(1);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('does not generate when the app comes back to the foreground, but reads again', async () => {
    let resume!: (state: string) => void;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => { resume = listener as (state: string) => void; return {remove: jest.fn()}; });
    await open();
    await screen.findByTestId('weekly-summary-content');
    await act(async () => { resume('background'); resume('active'); });
    await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(2));
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('shows a short empty line and a GENERATE REVIEW button when there is no review yet', async () => {
    mockSaved.mockResolvedValue(null);
    await open();
    expect(await screen.findByText(WEEKLY_EMPTY_MESSAGE)).toBeOnTheScreen();
    expect(screen.queryByTestId('weekly-summary-content')).toBeNull();
    expect(screen.getByText('GENERATE REVIEW')).toBeOnTheScreen();
    await ready(GENERATE);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('does not show the empty line while the review is still being read', async () => {
    mockSaved.mockReturnValue(new Promise(() => {}));
    await open();
    expect(await screen.findByText(/Reading the week.s signs/)).toBeOnTheScreen();
    expect(screen.queryByText(WEEKLY_EMPTY_MESSAGE)).toBeNull();
  });

  it('labels the button REGENERATE once there is a review', async () => {
    await open();
    await ready();
    expect(screen.getByText('REGENERATE')).toBeOnTheScreen();
    expect(screen.queryByText(WEEKLY_EMPTY_MESSAGE)).toBeNull();
  });

  it('generates exactly once on a press, shows the new text and re-reads the count', async () => {
    mockSaved.mockResolvedValue(null);
    mockGenerate.mockResolvedValue('The week in two paragraphs.');
    const user = userEvent.setup();
    await open();
    await screen.findByText(COUNT_LINE(1));
    await ready(GENERATE);
    mockAllowance.mockResolvedValue(allowance(2));

    await user.press(screen.getByRole('button', GENERATE));

    expect(await screen.findByTestId('weekly-summary-content')).toHaveTextContent('The week in two paragraphs.');
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(mockGenerate).toHaveBeenCalledWith('owner', 'Asia/Manila');
    expect(await screen.findByText(COUNT_LINE(2))).toBeOnTheScreen();
    expect(mockAllowance).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(WEEKLY_EMPTY_MESSAGE)).toBeNull();
  });

  it('ignores a second press while a generation is running and disables the button', async () => {
    let finish!: (value: string) => void;
    mockGenerate.mockReturnValue(new Promise<string>(done => { finish = done; }));
    const user = userEvent.setup();
    await open();
    await ready();

    await user.press(screen.getByRole('button', REGENERATE));
    await user.press(screen.getByRole('button', REGENERATE));

    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(screen.getByText('GENERATING…')).toBeOnTheScreen();
    await act(async () => { finish('Done.'); });
    expect(await screen.findByText('Done.')).toBeOnTheScreen();
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1, 2])('shows "%i of 2 used this week" with the reset day', async used => {
    mockAllowance.mockResolvedValue(allowance(used));
    await open();
    expect(await screen.findByText(COUNT_LINE(used))).toBeOnTheScreen();
  });

  it('is disabled at 2 of 2 and says why, but still shows the saved review', async () => {
    mockAllowance.mockResolvedValue(allowance(2));
    await open();
    expect(await screen.findByText(COUNT_LINE(2))).toBeOnTheScreen();
    expect(screen.getByText(WEEKLY_LIMIT_MESSAGE)).toBeOnTheScreen();
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent('A cached weekly reading.');
  });

  it('does not show the limit message while a review is still left', async () => {
    await open();
    await screen.findByText(COUNT_LINE(1));
    expect(screen.queryByText(WEEKLY_LIMIT_MESSAGE)).toBeNull();
  });

  it('keeps the button off until the count has loaded', async () => {
    mockAllowance.mockReturnValue(new Promise(() => {}));
    await open();
    await screen.findByTestId('weekly-summary-content');
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(screen.queryByText(/used this week/)).toBeNull();
  });

  it('shows no made-up number and keeps the button off when the count cannot be read', async () => {
    mockAllowance.mockRejectedValue(new Error('Could not read your weekly review count. Try again in a moment.'));
    await open();
    expect(await screen.findByText(/Could not read your weekly review count/)).toBeOnTheScreen();
    expect(screen.queryByText(/of 2 used this week/)).toBeNull();
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('can read the count again from a RETRY button', async () => {
    mockAllowance.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    await open();
    await screen.findByText(/offline/);
    await user.press(screen.getByRole('button', {name: 'Retry weekly review count'}));
    expect(await screen.findByText(COUNT_LINE(1))).toBeOnTheScreen();
    await ready();
  });

  it('re-reads the count when the server refuses with the weekly limit, and then disables the button', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByText(COUNT_LINE(1));
    await ready();
    // Another device used the last one: the first read was stale.
    mockAllowance.mockResolvedValue(allowance(2));
    mockGenerate.mockRejectedValueOnce(new WeeklySummaryLimitError());

    await user.press(screen.getByRole('button', REGENERATE));

    expect(await screen.findByRole('alert')).toHaveTextContent(WEEKLY_LIMIT_MESSAGE);
    expect(await screen.findByText(COUNT_LINE(2))).toBeOnTheScreen();
    expect(mockAllowance).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent('A cached weekly reading.');
  });

  it('recognises the limit by its code, not by its wording', async () => {
    mockGenerate.mockRejectedValueOnce(Object.assign(new Error('some other words'), {code: 'weekly-summary-limit'}));
    const user = userEvent.setup();
    await open();
    await ready();
    await user.press(screen.getByRole('button', REGENERATE));
    expect(await screen.findByRole('alert')).toHaveTextContent(/more on Monday/);
    expect(screen.queryByText(/some other words/)).toBeNull();
  });

  it('does not treat the old daily-limit database text as the weekly limit', async () => {
    mockGenerate.mockRejectedValueOnce(Object.assign(new Error('daily summary regeneration limit reached'), {code: 'P0001'}));
    const user = userEvent.setup();
    await open();
    await ready();
    await user.press(screen.getByRole('button', REGENERATE));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('daily summary regeneration limit reached');
    expect(alert).not.toHaveTextContent(/more on Monday/);
  });

  it('shows a failure as it is, keeps the old review, and re-reads the count (the server gave the try back)', async () => {
    mockGenerate.mockRejectedValueOnce(new Error('model unavailable'));
    const user = userEvent.setup();
    await open();
    await screen.findByText(COUNT_LINE(1));
    await ready();

    await user.press(screen.getByRole('button', REGENERATE));

    expect(await screen.findByRole('alert')).toHaveTextContent('model unavailable');
    await waitFor(() => expect(mockAllowance).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent('A cached weekly reading.');
    expect(await screen.findByText(COUNT_LINE(1))).toBeOnTheScreen();
    await ready();
  });

  it('clears an old error when the next attempt starts', async () => {
    mockGenerate.mockRejectedValueOnce(new Error('model unavailable'));
    const user = userEvent.setup();
    await open();
    await ready();
    await user.press(screen.getByRole('button', REGENERATE));
    await screen.findByText('model unavailable');
    await ready();
    await user.press(screen.getByRole('button', REGENERATE));
    expect(await screen.findByText('A regenerated weekly reading.')).toBeOnTheScreen();
    expect(screen.queryByText('model unavailable')).toBeNull();
  });

  it('discards a generation that finishes after eligibility changed, but still re-reads the count', async () => {
    let finish!: (value: string) => void;
    mockGenerate.mockReturnValue(new Promise<string>(done => { finish = done; }));
    const user = userEvent.setup();
    await open();
    await ready();
    await user.press(screen.getByRole('button', REGENERATE));
    mockSaved.mockReturnValue(new Promise(() => {}));
    await act(async () => { fireAccessChanged(); });
    await act(async () => { finish('Late private content'); });
    expect(screen.queryByText('Late private content')).toBeNull();
  });

  it('has no way to generate without AI permission, and does not read a count for it', async () => {
    mockAccess.mockResolvedValue({...afterAge, aiConsent: false, canReadDebrief: true, canGenerateDebrief: false});
    await open();
    await screen.findByTestId('weekly-summary-content');
    expect(screen.getByRole('button', REGENERATE)).toBeDisabled();
    expect(mockAllowance).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});
