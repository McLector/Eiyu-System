// @vitest-environment jsdom

import { QueryClient, dehydrate } from '@tanstack/react-query';
import { PersistQueryClientProvider, type PersistedClient } from '@tanstack/react-query-persist-client';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { initialUser, type Quest } from '@eiyu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Board's reads are saved in the browser, so a reload shows the last known quests at once. They belong to one
// account: another account, a sign-out or an expired session must never see them, and a broken copy changes nothing.

const shared = vi.hoisted(() => ({
  session: { user: { id: 'user-1' } } as { user: { id: string } } | null,
  loading: false,
  fetchSkills: vi.fn(),
  fetchBacklogQuests: vi.fn(),
  fetchLongQuests: vi.fn(),
  fetchProfile: vi.fn(),
  fetchStats: vi.fn(),
  fetchTodayHabits: vi.fn(),
}));

vi.mock('@eiyu/shared', async () => {
  const actual = await vi.importActual<typeof import('@eiyu/shared')>('@eiyu/shared');
  const { trackerAccess } = await import('../../test/tracker-fixtures');
  return {
    ...actual,
    fetchTrackerAccess: async () => trackerAccess({}, shared.session?.user.id ?? 'user-1'),
    prepareDay: async () => ({ basicPrepared: true, protectedPrepared: true, accessChanged: false }),
    subscribeTrackerAccessChanges: () => () => undefined,
    trackerErrorKind: () => null,
    ...shared,
  };
});
vi.mock('../session-context', () => ({ useSession: () => ({ session: shared.session, loading: shared.loading }) }));

import { EiyuProvider, queryClient as appClient, useEiyu } from '../eiyu-store';
import { QUERY_CACHE_BUSTER, QUERY_CACHE_KEY, QUERY_CACHE_MAX_AGE, persister, shouldPersistQuery } from '../query-persistence';

const quest = (over: Partial<Quest> = {}): Quest => ({
  id: 'habit-1', name: 'Piano', stat: 'INT', difficulty: 'Medium', easyVersion: 'One scale', description: null,
  questType: 'habit', archived: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], streak: 0, frozen: false,
  completed: false, targetCount: null, progressCount: 0, inputKind: 'custom', canWrite: true, ...over,
});

let store: ReturnType<typeof useEiyu> | null = null;
let seenQuestNames: string[] = [];
function Probe() {
  store = useEiyu();
  for (const q of store.user.quests) seenQuestNames.push(q.name);
  return null;
}

let client: QueryClient;
function Harness() {
  return (
    <PersistQueryClientProvider client={client} persistOptions={{ persister, maxAge: QUERY_CACHE_MAX_AGE, buster: QUERY_CACHE_BUSTER, dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery } }}>
      <EiyuProvider><Probe /></EiyuProvider>
    </PersistQueryClientProvider>
  );
}
function freshClient() { return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: QUERY_CACHE_MAX_AGE } } }); }

/** What an earlier visit left in the browser for `owner`. */
function saveCopy(owner: string, quests: Quest[], over: Partial<PersistedClient> = {}) {
  const saved = freshClient();
  saved.setQueryData(['habits', 'today', owner], quests);
  saved.setQueryData(['stats', owner], initialUser.stats);
  const copy: PersistedClient = { timestamp: Date.now(), buster: QUERY_CACHE_BUSTER, clientState: dehydrate(saved), ...over };
  window.localStorage.setItem(QUERY_CACHE_KEY, JSON.stringify(copy));
}
const stored = () => window.localStorage.getItem(QUERY_CACHE_KEY);
/** How many saved reads are in the browser. The persister may leave an empty shell behind; that holds nothing. */
const savedReads = () => { const raw = stored(); return raw === null ? 0 : (JSON.parse(raw) as PersistedClient).clientState.queries.length; };

beforeEach(() => {
  store = null;
  seenQuestNames = [];
  window.localStorage.clear();
  client = freshClient();
  shared.session = { user: { id: 'user-1' } };
  shared.loading = false;
  shared.fetchSkills.mockResolvedValue([]);
  shared.fetchBacklogQuests.mockResolvedValue([]);
  shared.fetchLongQuests.mockResolvedValue([]);
  shared.fetchProfile.mockResolvedValue({ displayName: 'Test', userClass: 'Ranger', timeZone: 'UTC' });
  shared.fetchStats.mockResolvedValue(initialUser.stats);
  shared.fetchTodayHabits.mockResolvedValue([quest({ name: 'Fresh from server' })]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the app client keeps what it saves', () => {
  it('holds queries in memory at least as long as the saved copy lasts', () => {
    expect(appClient.getDefaultOptions().queries?.gcTime).toBeGreaterThanOrEqual(QUERY_CACHE_MAX_AGE);
  });
});

describe('restoring a saved copy', () => {
  it('shows the saved quests before the network answers, then the fresh ones', async () => {
    saveCopy('user-1', [quest({ name: 'Saved piano' })]);
    shared.fetchTodayHabits.mockReturnValue(new Promise(() => {}));
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Saved piano']));
  });

  it('replaces the saved quests with the fresh answer', async () => {
    saveCopy('user-1', [quest({ name: 'Saved piano' })]);
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Fresh from server']));
  });

  it('never shows another account\'s saved quests, not even for one render', async () => {
    saveCopy('user-1', [quest({ name: 'Foreign quest' })]);
    shared.session = { user: { id: 'user-2' } };
    shared.fetchTodayHabits.mockResolvedValue([quest({ id: 'h2', name: 'Mine' })]);
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Mine']));
    expect(seenQuestNames).not.toContain('Foreign quest');
    await waitFor(() => expect(stored() ?? '').not.toContain('Foreign quest'), { timeout: 4000 });
  });

  it('does not judge the saved copy while the session is still being checked', async () => {
    saveCopy('user-1', [quest({ name: 'Saved piano' })]);
    shared.session = null;
    shared.loading = true;
    shared.fetchTodayHabits.mockReturnValue(new Promise(() => {}));
    const view = render(<Harness />);
    await act(async () => { await new Promise(r => setTimeout(r, 100)); });
    expect(stored()).not.toBeNull();
    shared.session = { user: { id: 'user-1' } };
    shared.loading = false;
    view.rerender(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Saved piano']));
  });

  it('ignores a copy from an older build (buster mismatch)', async () => {
    saveCopy('user-1', [quest({ name: 'Old shape' })], { buster: 'web-board-0' });
    shared.fetchTodayHabits.mockReturnValue(new Promise(() => {}));
    render(<Harness />);
    await act(async () => { await new Promise(r => setTimeout(r, 150)); });
    expect(seenQuestNames).not.toContain('Old shape');
  });

  it('ignores a copy older than a week', async () => {
    saveCopy('user-1', [quest({ name: 'Ancient' })], { timestamp: Date.now() - QUERY_CACHE_MAX_AGE - 60_000 });
    shared.fetchTodayHabits.mockReturnValue(new Promise(() => {}));
    render(<Harness />);
    await act(async () => { await new Promise(r => setTimeout(r, 150)); });
    expect(seenQuestNames).not.toContain('Ancient');
  });

  it('loads the board normally when the saved copy is corrupt', async () => {
    window.localStorage.setItem(QUERY_CACHE_KEY, '{not json');
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Fresh from server']));
  });

  it('loads the board normally when the browser storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Fresh from server']));
  });
});

describe('what is written', () => {
  it('saves the Board\'s reads and never the tracker capability or anything outside the list', async () => {
    render(<Harness />);
    await waitFor(() => expect(store?.user.quests).toHaveLength(1));
    client.setQueryData(['weeklyAllowance', 'user-1'], { allowed: true });
    client.setQueryData(['historyRange', 'user-1', 'a', 'b'], { big: true });
    await waitFor(() => expect(stored()).not.toBeNull(), { timeout: 4000 });
    await waitFor(() => {
      const names = (JSON.parse(stored()!) as PersistedClient).clientState.queries.map(q => q.queryKey[0]);
      expect(names).toContain('habits');
      expect(names).not.toContain('tracker');
      expect(names).not.toContain('weeklyAllowance');
      expect(names).not.toContain('historyRange');
    }, { timeout: 4000 });
  });
});

describe('leaving the account', () => {
  it('removes the saved copy the moment the session ends', async () => {
    saveCopy('user-1', [quest({ name: 'Saved piano' })]);
    const view = render(<Harness />);
    await waitFor(() => expect(store?.user.quests).toHaveLength(1));
    shared.session = null;
    view.rerender(<Harness />);
    await waitFor(() => expect(savedReads()).toBe(0), { timeout: 4000 });
    expect(stored() ?? '').not.toContain('Saved piano');
    expect(store?.user.quests).toEqual([]);
  });

  it('removes a saved copy found on a start with no session', async () => {
    saveCopy('user-1', [quest({ name: 'Saved piano' })]);
    shared.session = null;
    render(<Harness />);
    await waitFor(() => expect(savedReads()).toBe(0), { timeout: 4000 });
    expect(stored() ?? '').not.toContain('Saved piano');
  });

  it('keeps nothing of the old account when another one signs in', async () => {
    const view = render(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Fresh from server']));
    shared.session = { user: { id: 'user-2' } };
    shared.fetchTodayHabits.mockResolvedValue([quest({ id: 'h2', name: 'Second account' })]);
    view.rerender(<Harness />);
    await waitFor(() => expect(store?.user.quests.map(q => q.name)).toEqual(['Second account']));
    await waitFor(() => expect(stored() ?? '').not.toContain('user-1'), { timeout: 4000 });
  });
});
