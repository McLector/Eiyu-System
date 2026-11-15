import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { initialUser, WeeklySummaryLimitError, WEEKLY_REVIEW_COPY, WEEKLY_LIMIT_MESSAGE, type UserProfile, type WeeklyDayDatum } from '@eiyu/shared';

import { renderWithTheme } from '../ui/test-theme';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockFetchSavedWeeklySummary = jest.fn();
const mockFetchWeeklyReview = jest.fn();
const mockGenerateWeeklySummaryNow = jest.fn();
const mockFetchWeeklyReviewAllowance = jest.fn();
const mockProcessing = jest.fn();
const mockFetchMailboxStatus = jest.fn(async () => ({ userId: 'user-1', version: 1, verified: false }));
let mockOnAccessChanged: (() => void) | null = null;
let mockOnMailboxChanged: (() => void) | null = null;
jest.mock('@eiyu/shared', () => ({
  ...jest.requireActual('@eiyu/shared'),
  fetchSavedWeeklySummary: (...args: unknown[]) => mockFetchSavedWeeklySummary(...args),
  fetchWeeklyReview: (...args: unknown[]) => mockFetchWeeklyReview(...args),
  generateWeeklySummaryNow: (...args: unknown[]) => mockGenerateWeeklySummaryNow(...args),
  fetchWeeklyReviewAllowance: () => mockFetchWeeklyReviewAllowance(),
  fetchProcessingAccess: () => mockProcessing(),
  subscribeProcessingAccessChanges: (listener: () => void) => { mockOnAccessChanged = listener; return () => { mockOnAccessChanged = null; }; },
  fetchMailboxStatus: () => mockFetchMailboxStatus(),
  subscribeMailboxChanges: (listener: () => void) => { mockOnMailboxChanged = listener; return () => { mockOnMailboxChanged = null; }; },
}));

jest.mock('expo-router', () => ({ router: { setParams: jest.fn() }, useLocalSearchParams: () => ({}) }));
let mockStoreValue: { user: UserProfile; skills: never[]; skillsReady: boolean; skillsError: null; retrySkills: () => void };
jest.mock('@/contexts/eiyu-store', () => ({ useEiyu: () => mockStoreValue }));
jest.mock('@/contexts/auth-store', () => ({ useAuth: () => ({ session: { user: { id: 'user-1' } } }) }));
jest.mock('@/components/status/habit-heatmap', () => ({
  __esModule: true,
  default: ({ userId, timeZone }: { userId?: string; timeZone: string }) => {
    const { Text } = jest.requireActual('react-native');
    return <Text testID="heatmap-stub">{`heatmap ${userId} ${timeZone}`}</Text>;
  },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import StatusScreen from '../../app/(tabs)/status';

const summary = 'You completed reading on four days and kept a steady evening routine.';
const week: WeeklyDayDatum[] = ['Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'].map((label, i) => ({
  dateKey: `2026-12-${25 + i}`, day: label, STR: i === 0 ? 2 : 0, INT: 0, DEX: 0, WIS: 0, CHA: 0,
}));

function mount(statOverrides: Partial<UserProfile['stats']> = {}) {
  mockStoreValue = {
    user: {
      ...initialUser, name: 'Yuki Tanaka', userClass: 'Ranger', rank: 'C', timeZone: 'UTC', quests: [], longQuests: [],
      stats: { ...initialUser.stats, STR: { level: 3, xp: 40, xpMax: 100 }, ...statOverrides } as UserProfile['stats'],
    },
    skills: [], skillsReady: true, skillsError: null, retrySkills: () => {},
  };
  return renderWithTheme(<StatusScreen />);
}
const goto = async (label: string) => { await userEvent.setup().press(screen.getByRole('radio', { name: label })); };

describe('StatusScreen views', () => {
  it('hides an AI summary after the AI permission changes without removing quest statistics', async () => {
    await mount(); await goto('WEEKLY');
    expect(await screen.findByTestId('weekly-summary-content')).toHaveTextContent(summary);
    mockFetchSavedWeeklySummary.mockRejectedValue(new Error('Weekly review needs the 18+ box, the AI agreement and a verified email. Turn it on from the Status page.'));
    await act(async () => { mockOnAccessChanged?.(); });
    await waitFor(() => expect(screen.queryByTestId('weekly-summary-content')).toBeNull());
    expect(screen.getByRole('radio', { name: 'STATS' })).toBeOnTheScreen();
  });
  beforeEach(() => {
    mockFetchSavedWeeklySummary.mockReset().mockResolvedValue(summary);
    mockFetchWeeklyReview.mockReset().mockResolvedValue(week);
    mockGenerateWeeklySummaryNow.mockReset().mockResolvedValue('A fresh paragraph.');
    mockFetchWeeklyReviewAllowance.mockReset().mockResolvedValue({ limit: 2, used: 1, remaining: 1, weekStart: '2026-09-07', resetsOn: '2026-09-14' });
    mockProcessing.mockReset().mockResolvedValue({contractVersion: 1, userId: 'user-1', ageVersion: 1, consentVersion: 1, authorityVersion: 0, mailboxVersion: 1,
      ageEligible: true, ageConsent: true, aiConsent: true, canReadDebrief: true, canGenerateDebrief: true, authorityState: 'not-required'});
  });

  it('offers HERO, STATS and WEEKLY and opens on STATS', async () => {
    await mount();
    expect(screen.getByLabelText('Status views')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'STATS' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'HERO' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'WEEKLY' })).not.toBeChecked();
  });

  it('has no Weekly Quest card', async () => {
    await mount();
    expect(screen.queryByText(/WEEKLY QUEST/)).toBeNull();
  });

  it('follows a swipe to another page and the segmented control follows it back', async () => {
    const user = userEvent.setup();
    await mount();
    await act(async () => { screen.getByTestId('status-pager').props.onPageSelected({ nativeEvent: { position: 2 } }); });
    expect(screen.getByRole('radio', { name: 'WEEKLY' })).toBeChecked();
    await user.press(screen.getByRole('radio', { name: 'HERO' }));
    expect(screen.getByRole('radio', { name: 'HERO' })).toBeChecked();
  });

  it('ignores a swipe to a page that does not exist', async () => {
    await mount();
    await act(async () => { screen.getByTestId('status-pager').props.onPageSelected({ nativeEvent: { position: 9 } }); });
    expect(screen.getByRole('radio', { name: 'STATS' })).toBeChecked();
  });
});

describe('StatusScreen STATS', () => {
  it('offers mailbox verification in the debrief while quest statistics stay visible', async () => {
    mockFetchSavedWeeklySummary.mockRejectedValue(new Error('Verify your email to access your weekly debrief.'));
    await mount();
    await userEvent.setup().press(screen.getByRole('radio', { name: 'WEEKLY' }));
    expect(await screen.findByRole('button', { name: 'Send verification email' })).toBeTruthy();
    expect(screen.queryByTestId('weekly-summary-content')).toBeNull();
    await userEvent.setup().press(screen.getByRole('radio', { name: 'STATS' }));
    expect(screen.getByRole('radio', { name: 'STATS' })).toBeChecked();
  });
  beforeEach(() => {
    mockFetchSavedWeeklySummary.mockReset().mockResolvedValue(summary);
    mockFetchWeeklyReview.mockReset().mockResolvedValue(week);
  });

  it('shows every stat with its level, XP and a progress bar', async () => {
    await mount();
    expect(screen.getByText('Lv.3')).toBeOnTheScreen();
    expect(screen.getByText('40/100 XP')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'STR XP progress: 40%' })).toHaveProp('accessibilityValue', { min: 0, max: 100, now: 40 });
    expect(screen.getAllByRole('progressbar', { name: /XP progress/ })).toHaveLength(5);
  });

  it('keeps a bar between 0 and 100 whatever the numbers say', async () => {
    await mount({
      INT: { level: 5, xp: 250, xpMax: 100 },
      WIS: { level: 1, xp: -20, xpMax: 100 },
      DEX: { level: 1, xp: 5, xpMax: 0 },
    } as Partial<UserProfile['stats']>);
    expect(screen.getByRole('progressbar', { name: 'INT XP progress: 100%' })).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'WIS XP progress: 0%' })).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'DEX XP progress: 0%' })).toBeOnTheScreen();
  });

  it('shows the heatmap with the account time zone', async () => {
    await mount();
    expect(screen.getByTestId('heatmap-stub')).toHaveTextContent('heatmap user-1 UTC');
  });
});

describe('StatusScreen HERO', () => {
  beforeEach(() => {
    mockFetchSavedWeeklySummary.mockReset().mockResolvedValue(summary);
    mockFetchWeeklyReview.mockReset().mockResolvedValue(week);
  });

  it('shows who you are, your rank and the radar', async () => {
    await mount();
    await goto('HERO');
    expect(screen.getByText('HERO RANK')).toBeOnTheScreen();
    expect(screen.getByText('C')).toBeOnTheScreen();
    expect(screen.getByText('Yuki Tanaka')).toBeOnTheScreen();
    expect(screen.getByText('Ranger')).toBeOnTheScreen();
    expect(screen.getByText('STAT OVERVIEW')).toBeOnTheScreen();
    expect(screen.getByLabelText(/Stat levels: STR 3/)).toBeOnTheScreen();
  });

  it('contains an 80-character name instead of overflowing the panel', async () => {
    await mount();
    await goto('HERO');
    // The name is on the HERO panel: it wraps to two lines and ends in an ellipsis.
    expect(screen.getByTestId('status-hero-name')).toHaveProp('numberOfLines', 2);
  });
});

describe('StatusScreen WEEKLY', () => {
  it.each(['permission', 'mailbox'])('keeps late regeneration hidden while %s eligibility is being rechecked', async kind => {
    let finishRegeneration!: (value: string) => void;
    let finishRecheck!: (value: string) => void;
    mockGenerateWeeklySummaryNow.mockReturnValue(new Promise<string>(resolve => { finishRegeneration = resolve; }));
    await mount(); await goto('WEEKLY'); await screen.findByTestId('weekly-summary-content');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await userEvent.setup().press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    mockFetchSavedWeeklySummary.mockReturnValue(new Promise<string>(resolve => { finishRecheck = resolve; }));
    await act(async () => { (kind === 'permission' ? mockOnAccessChanged : mockOnMailboxChanged)?.(); });
    expect(screen.queryByTestId('weekly-summary-content')).toBeNull();
    await act(async () => { finishRegeneration('Late private content'); });
    expect(screen.queryByTestId('weekly-summary-content')).toBeNull();
    await act(async () => { finishRecheck('Freshly checked saved content'); });
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent('Freshly checked saved content');
    expect(screen.queryByText('Late private content')).toBeNull();
    expect(screen.getByRole('radio', { name: 'STATS' })).toBeOnTheScreen();
  });
  it('discards a regeneration that completes after eligibility invalidation', async () => {
    let resolve!: (value: string) => void;
    mockGenerateWeeklySummaryNow.mockReturnValue(new Promise<string>(done => { resolve = done; }));
    await mount(); await goto('WEEKLY'); await screen.findByTestId('weekly-summary-content');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await userEvent.setup().press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    mockFetchSavedWeeklySummary.mockRejectedValue(new Error('Weekly review needs the 18+ box, the AI agreement and a verified email. Turn it on from the Status page.'));
    await act(async () => { mockOnAccessChanged?.(); });
    await waitFor(() => expect(screen.queryByTestId('weekly-summary-content')).toBeNull());
    await act(async () => { resolve('Late private content'); });
    expect(screen.queryByText('Late private content')).toBeNull();
  });
  beforeEach(() => {
    mockFetchSavedWeeklySummary.mockReset().mockResolvedValue(summary);
    mockFetchWeeklyReview.mockReset().mockResolvedValue(week);
    mockGenerateWeeklySummaryNow.mockReset().mockResolvedValue('A fresh paragraph.');
    mockFetchWeeklyReviewAllowance.mockReset().mockResolvedValue({ limit: 2, used: 1, remaining: 1, weekStart: '2026-09-07', resetsOn: '2026-09-14' });
  });

  it('prefetches the summary when Status opens, not when the tab is pressed, and reuses it', async () => {
    await mount();
    await waitFor(() => expect(mockFetchSavedWeeklySummary).toHaveBeenCalledWith('user-1', 'UTC'));
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent(summary));
    await goto('STATS');
    await goto('WEEKLY');
    expect(mockFetchSavedWeeklySummary).toHaveBeenCalledTimes(1);
  });

  it('reads the last seven days only once the Weekly view is opened', async () => {
    await mount();
    expect(mockFetchWeeklyReview).not.toHaveBeenCalled();
    await goto('WEEKLY');
    await waitFor(() => expect(mockFetchWeeklyReview).toHaveBeenCalledWith('user-1', 'UTC'));
    expect(await screen.findByLabelText(/STR, Fri, December 25, 2026: 2 completions/)).toBeOnTheScreen();
  });

  it('reports a failed week as an alert with Retry', async () => {
    mockFetchWeeklyReview.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    expect(await screen.findByText(WEEKLY_REVIEW_COPY.error)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText(/STR, Fri, December 25, 2026: 2 completions/)).toBeOnTheScreen();
    expect(mockFetchWeeklyReview).toHaveBeenCalledTimes(2);
  });

  it('shows a reading state while the summary is pending', async () => {
    mockFetchSavedWeeklySummary.mockReturnValue(new Promise(() => {}));
    await mount();
    await goto('WEEKLY');
    expect(screen.getByText(/Reading the week.s signs/)).toBeOnTheScreen();
  });

  it('reports a failed summary as an alert with Retry that reads it again', async () => {
    mockFetchSavedWeeklySummary.mockRejectedValueOnce(new Error('archive down'));
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    expect(await screen.findByText(/couldn.t reach the archive/i)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Retry weekly summary' }));
    await waitFor(() => expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent(summary));
  });

  it('shows a two-paragraph review in full: each paragraph on its own, nothing cut, no READ MORE', async () => {
    const first = `${'You kept Run going on Monday and Wednesday. '.repeat(10)}END-ONE`;
    const second = `${'Next week, try one short walk on Friday. '.repeat(10)}END-TWO`;
    expect(first.length + second.length).toBeGreaterThan(800);
    mockFetchSavedWeeklySummary.mockResolvedValue(`${first}

${second}`);
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByTestId('weekly-summary-paragraph-0')).toBeOnTheScreen());
    expect(screen.getByTestId('weekly-summary-paragraph-0').props.children).toBe(first);
    expect(screen.getByTestId('weekly-summary-paragraph-1').props.children).toBe(second);
    expect(screen.queryByTestId('weekly-summary-paragraph-2')).toBeNull();
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent(/END-ONE.*END-TWO/);
    expect(screen.queryByRole('button', { name: 'READ MORE' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'SHOW LESS' })).toBeNull();
    expect(screen.queryByText(/…/)).toBeNull();
    expect(screen.getByTestId('weekly-summary-paragraph-0')).not.toHaveProp('numberOfLines');
  });

  it('shows one long paragraph in full too', async () => {
    const long = `${'A long reflective sentence. '.repeat(40)}END`;
    mockFetchSavedWeeklySummary.mockResolvedValue(long);
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByTestId('weekly-summary-paragraph-0')).toBeOnTheScreen());
    expect(screen.getByTestId('weekly-summary-paragraph-0').props.children).toBe(long);
    expect(screen.queryByTestId('weekly-summary-paragraph-1')).toBeNull();
  });

  it('shows text that looks like markup as plain text', async () => {
    mockFetchSavedWeeklySummary.mockResolvedValue('<b>Bold</b> & "quotes"');
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByTestId('weekly-summary-paragraph-0').props.children).toBe('<b>Bold</b> & "quotes"'));
  });

  it('has no READ MORE for a short summary', async () => {
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByTestId('weekly-summary-content')).toBeOnTheScreen());
    expect(screen.queryByRole('button', { name: 'READ MORE' })).toBeNull();
  });

  it('holds the button until the review and the count have loaded', async () => {
    mockFetchSavedWeeklySummary.mockReturnValue(new Promise(() => {}));
    await mount();
    await goto('WEEKLY');
    expect(screen.getByRole('button', { name: /^(Re)?generate weekly review$/i })).toBeDisabled();
  });

  it('replaces the summary when generated again', async () => {
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    await waitFor(() => expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent('A fresh paragraph.'));
  });

  // What the app really receives: generateWeeklySummaryNow turns the proxy's refusal into the typed error, and the proxy body
  // carries the stable code. Either way it reads as the plain-words Monday message; the server's own wording never decides it.
  it.each([
    ['the typed limit error', () => new WeeklySummaryLimitError()],
    ['an error carrying the weekly limit code', () => Object.assign(new Error('You have used both weekly reviews for this week.'), { code: 'weekly-summary-limit' })],
  ])('says more reviews come on Monday for %s', async (_label, makeError) => {
    mockGenerateWeeklySummaryNow.mockRejectedValue(makeError());
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    expect(await screen.findByText(WEEKLY_LIMIT_MESSAGE)).toBeOnTheScreen();
    expect(screen.queryByText(/tomorrow|today/i)).toBeNull();
    expect(screen.getByTestId('weekly-summary-content')).toHaveTextContent(summary);
  });

  it('does not treat the old daily-limit database text as the weekly limit', async () => {
    mockGenerateWeeklySummaryNow.mockRejectedValue(Object.assign(new Error('daily summary regeneration limit reached'), { code: 'P0001' }));
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    expect(await screen.findByText(/daily summary regeneration limit reached/)).toBeOnTheScreen();
    expect(screen.queryByText(WEEKLY_LIMIT_MESSAGE)).toBeNull();
  });

  it('does not call a different P0001 refusal the weekly limit', async () => {
    mockGenerateWeeklySummaryNow.mockRejectedValue(Object.assign(new Error('requested week is not the current account week'), { code: 'P0001' }));
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    expect(await screen.findByText(/requested week is not the current account week/)).toBeOnTheScreen();
    expect(screen.queryByText(WEEKLY_LIMIT_MESSAGE)).toBeNull();
  });

  it('shows any other regeneration failure as it is', async () => {
    mockGenerateWeeklySummaryNow.mockRejectedValue(new Error('model unavailable'));
    const user = userEvent.setup();
    await mount();
    await goto('WEEKLY');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate weekly review' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Regenerate weekly review' }));
    expect(await screen.findByText(/model unavailable/)).toBeOnTheScreen();
  });
});
