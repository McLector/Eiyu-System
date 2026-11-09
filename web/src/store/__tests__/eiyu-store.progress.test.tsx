// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialUser, type Quest, type TrackerAccess } from '@eiyu/shared';

// Counter taps on the web board: several taps can be in flight at once, and their answers can arrive in any order.

const shared = vi.hoisted(() => ({
  session: { user: { id: 'owner-a' } } as { user: { id: string } } | null,
  fetchTrackerAccess: vi.fn(), fetchAccountAge: vi.fn(), prepareDay: vi.fn(), subscribe: vi.fn(), kind: vi.fn(),
  incrementHabitProgress: vi.fn(),
  fetchTodayHabits: vi.fn(), fetchBacklogQuests: vi.fn(), fetchLongQuests: vi.fn(), fetchProfile: vi.fn(), fetchStats: vi.fn(),
}));

vi.mock('@eiyu/shared', async () => ({
  ...(await vi.importActual<typeof import('@eiyu/shared')>('@eiyu/shared')),
  fetchTrackerAccess: shared.fetchTrackerAccess,
  fetchAccountAge: shared.fetchAccountAge,
  prepareDay: shared.prepareDay,
  subscribeTrackerAccessChanges: shared.subscribe,
  trackerErrorKind: shared.kind,
  incrementHabitProgress: shared.incrementHabitProgress,
  fetchTodayHabits: shared.fetchTodayHabits, fetchBacklogQuests: shared.fetchBacklogQuests, fetchLongQuests: shared.fetchLongQuests,
  fetchProfile: shared.fetchProfile, fetchStats: shared.fetchStats,
}));
vi.mock('../session-context', () => ({ useSession: () => ({ session: shared.session }) }));

import { EiyuProvider, useEiyu } from '../eiyu-store';
import { trackerAccess } from '../../test/tracker-fixtures';

const base = { description: null, easyVersion: 'x', archived: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], streak: 0, frozen: false, completed: false, questType: 'habit', difficulty: 'Medium', stat: 'STR', inputKind: 'basic', canWrite: true };
const jar = (progressCount: number, targetCount = 8) => ({ ...base, id: 'jar', name: 'Fill the jar', targetCount, progressCount }) as unknown as Quest;

let store: ReturnType<typeof useEiyu> | null = null;
/** Every value the jar showed on a render, so a one-frame flash cannot slip between two assertions. */
let renders: (number | undefined)[] = [];
function Probe() {
  store = useEiyu();
  renders.push(store.user.quests.find(q => q.id === 'jar')?.progressCount);
  return null;
}
const shown = () => store?.user.quests.find(q => q.id === 'jar')?.progressCount;

/** react-query tells the screen about a cache write on the next macrotask, so let that render before looking. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

/** A call to the server that the test answers (or refuses) itself, in whatever order it likes. */
function pendingCalls() {
  const calls: { resolve: (count: number) => void; reject: (error: unknown) => void }[] = [];
  shared.incrementHabitProgress.mockImplementation(() => new Promise<number>((resolve, reject) => { calls.push({ resolve, reject }); }));
  return calls;
}

/** What the board reads back from the server from now on. */
const serverHolds = (count: number) => shared.fetchTodayHabits.mockImplementation(async () => [jar(count)]);

async function mount(start: Quest) {
  const access: TrackerAccess = trackerAccess({}, 'owner-a');
  shared.fetchTrackerAccess.mockResolvedValue(access);
  shared.fetchTodayHabits.mockImplementation(async () => [start]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><EiyuProvider><Probe /></EiyuProvider></QueryClientProvider>);
  await waitFor(() => expect(store?.user.quests.length).toBe(1));
  await waitFor(() => expect(store?.tracker).toBeTruthy());
  return client;
}

beforeEach(() => {
  store = null;
  renders = [];
  shared.session = { user: { id: 'owner-a' } };
  for (const fn of Object.values(shared)) if (typeof fn === 'function' && 'mockReset' in fn) (fn as ReturnType<typeof vi.fn>).mockReset();
  shared.subscribe.mockReturnValue(() => undefined);
  shared.kind.mockReturnValue(null);
  shared.prepareDay.mockResolvedValue({ basicPrepared: true, protectedPrepared: true, accessChanged: false });
  shared.fetchBacklogQuests.mockResolvedValue([]);
  shared.fetchLongQuests.mockResolvedValue([]);
  shared.fetchProfile.mockResolvedValue({ displayName: 'A', userClass: 'Hunter', timeZone: 'UTC' });
  shared.fetchStats.mockResolvedValue(initialUser.stats);
});
afterEach(cleanup);

describe('a counter tap on the web board', () => {
  it('shows one tap once: 3 plus a tap reads 4 and stays 4 when the server confirms', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    renders = [];
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    expect(shown()).toBe(4);
    await act(async () => { calls[0].resolve(4); });
    expect(shown()).toBe(4);
    expect(new Set(renders)).toEqual(new Set([4]));
  });

  it('keeps counting the taps still waiting when an earlier one is confirmed: 3, tap, tap reads 5 and never 4', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    renders = [];
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    expect(shown()).toBe(5);
    serverHolds(5);
    await act(async () => { calls[0].resolve(4); });
    expect(shown()).toBe(5);
    await act(async () => { calls[1].resolve(5); });
    expect(shown()).toBe(5);
    // Once the second tap was on screen, no render fell back to 4 while the answers came in.
    expect(renders.slice(renders.indexOf(5)).every(count => count === 5)).toBe(true);
  });

  it('ends on the highest count when the answers arrive out of order', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    serverHolds(5);
    await act(async () => { calls[1].resolve(5); });
    await act(async () => { calls[0].resolve(4); });
    expect(shown()).toBe(5);
  });

  it('counts a tap made before the screen has re-rendered, from the count the board holds now', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    act(() => { store!.adjustProgress('jar', 1); store!.adjustProgress('jar', 1); });
    await settle();
    expect(shown()).toBe(5);
    expect(calls).toHaveLength(2);
    serverHolds(5);
    await act(async () => { calls[0].resolve(4); calls[1].resolve(5); });
    expect(shown()).toBe(5);
  });

  it('settles on what the server holds after a refused tap while another is in flight', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    // The first is refused, so only the second counts: the server holds 4.
    shared.fetchTodayHabits.mockImplementation(async () => [jar(4)]);
    await act(async () => { calls[0].reject(new Error('Network down')); });
    await act(async () => { calls[1].resolve(4); });
    await waitFor(() => expect(shown()).toBe(4));
  });

  it('puts the count back to what the server holds when a lone tap is refused', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    expect(shown()).toBe(4);
    await act(async () => { calls[0].reject(new Error('Network down')); });
    await waitFor(() => expect(shown()).toBe(3));
    expect(store?.questsError).toBeTruthy();
  });

  it('does not send a tap that would not change the count, at either end', async () => {
    const calls = pendingCalls();
    await mount(jar(0, 3));
    act(() => store!.adjustProgress('jar', -1));
    await settle();
    expect(calls).toHaveLength(0);
    expect(shown()).toBe(0);
    cleanup();
    await mount(jar(3, 3));
    act(() => store!.adjustProgress('jar', 1));
    await settle();
    expect(calls).toHaveLength(0);
    expect(shown()).toBe(3);
  });

  it('shows a decrement once: 3 minus a tap reads 2 and stays 2', async () => {
    const calls = pendingCalls();
    await mount(jar(3));
    act(() => store!.adjustProgress('jar', -1));
    await settle();
    expect(shown()).toBe(2);
    await act(async () => { calls[0].resolve(2); });
    expect(shown()).toBe(2);
  });
});
