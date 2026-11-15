// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { initialUser, skillsQueryKey, type Quest, type Skill } from '@eiyu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Skills on the web store: read through fetchSkills under the account's key, refreshed after every write that can change
// them, and gone the moment the account changes or signs out.

const shared = vi.hoisted(() => ({
  session: { user: { id: 'user-1' } } as { user: { id: string } } | null,
  fetchSkills: vi.fn(),
  completeHabit: vi.fn(),
  undoCompletion: vi.fn(),
  completeHabitRecovery: vi.fn(),
  deleteHabit: vi.fn(),
  archiveHabit: vi.fn(),
  updateHabit: vi.fn(),
  createHabit: vi.fn(),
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
vi.mock('../session-context', () => ({ useSession: () => ({ session: shared.session }) }));

import { EiyuProvider, useEiyu } from '../eiyu-store';

const quest = (over: Partial<Quest> = {}): Quest => ({
  id: 'habit-1', name: 'Piano', stat: 'INT', difficulty: 'Medium', easyVersion: 'One scale', description: null,
  questType: 'habit', archived: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], streak: 0, frozen: false,
  completed: false, targetCount: null, progressCount: 0, inputKind: 'custom', canWrite: true, ...over,
});
const skill = (over: Partial<Skill> = {}): Skill => ({ id: 's1', habitId: 'habit-1', name: 'Piano', tracking: true, xp: 40, ...over });

let store: ReturnType<typeof useEiyu> | null = null;
function Probe() {
  store = useEiyu();
  return null;
}

let client: QueryClient;
function Harness() {
  return (
    <QueryClientProvider client={client}>
      <EiyuProvider><Probe /></EiyuProvider>
    </QueryClientProvider>
  );
}
function mount(quests: Quest[] = [quest()]) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  shared.fetchTodayHabits.mockResolvedValue(quests);
  return render(<Harness />);
}

beforeEach(() => {
  store = null;
  shared.session = { user: { id: 'user-1' } };
  shared.fetchSkills.mockResolvedValue([skill()]);
  for (const name of ['completeHabit', 'undoCompletion', 'completeHabitRecovery', 'deleteHabit', 'archiveHabit', 'updateHabit', 'createHabit'] as const) {
    shared[name].mockResolvedValue(undefined);
  }
  shared.fetchBacklogQuests.mockResolvedValue([]);
  shared.fetchLongQuests.mockResolvedValue([]);
  shared.fetchProfile.mockResolvedValue({ displayName: 'Test', userClass: 'Ranger', timeZone: 'UTC' });
  shared.fetchStats.mockResolvedValue(initialUser.stats);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const customValues = {
  name: 'Piano', easyVersion: 'One scale', description: null, questType: 'habit' as const, time: '08:00',
  days: [0, 1, 2, 3, 4, 5, 6], stat: 'INT' as const, difficulty: 'Medium' as const, targetCount: null,
};

describe('web store skills read', () => {
  it('reads the skills of the signed-in account and says when they are ready', async () => {
    mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(shared.fetchSkills).toHaveBeenCalledWith('user-1');
    expect(store?.skills).toEqual([skill()]);
    expect(store?.skillsError).toBeNull();
  });

  it('an account with no skills has an empty list, ready, no error', async () => {
    shared.fetchSkills.mockResolvedValue([]);
    mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills).toEqual([]);
    expect(store?.skillsError).toBeNull();
  });

  it('a failed read is not ready, has an error of its own, and does not become a Board error', async () => {
    shared.fetchSkills.mockRejectedValue(new Error('boom'));
    mount();
    await waitFor(() => expect(store?.skillsError).toBeTruthy());
    expect(store?.skillsReady).toBe(false);
    expect(store?.skills).toEqual([]);
    expect(store?.questsError).toBeNull();
    await waitFor(() => expect(store?.user.quests).toHaveLength(1));
  });

  it('retrySkills reads again', async () => {
    shared.fetchSkills.mockRejectedValueOnce(new Error('boom'));
    mount();
    await waitFor(() => expect(store?.skillsError).toBeTruthy());
    await act(async () => { await store!.retrySkills(); });
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills).toEqual([skill()]);
  });
});

describe('web store skills stay current', () => {
  async function ready(quests?: Quest[]) {
    mount(quests);
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    await waitFor(() => expect(store?.tracker).toBeTruthy());
    await waitFor(() => expect(store?.user.quests.length).toBeGreaterThan(0));
    shared.fetchSkills.mockClear();
  }

  it('reads again after a completion', async () => {
    await ready();
    shared.fetchSkills.mockResolvedValue([skill({ xp: 60 })]);
    await act(async () => { await store!.toggleQuest('habit-1'); });
    expect(shared.completeHabit).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills[0].xp).toBe(60));
  });

  it('reads again after an undo', async () => {
    await ready([quest({ completed: true })]);
    shared.fetchSkills.mockResolvedValue([skill({ xp: 20 })]);
    await act(async () => { await store!.toggleQuest('habit-1'); });
    expect(shared.undoCompletion).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills[0].xp).toBe(20));
  });

  it('reads again after a recovery completion', async () => {
    await ready([quest({ frozen: true })]);
    shared.fetchSkills.mockResolvedValue([skill({ xp: 44 })]);
    await act(async () => { await store!.completeRecovery('habit-1'); });
    expect(shared.completeHabitRecovery).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills[0].xp).toBe(44));
  });

  it('reads again after a quest save (a new skill, a switch, a rename)', async () => {
    await ready();
    shared.fetchSkills.mockResolvedValue([skill({ name: 'Scales' })]);
    await act(async () => { await store!.saveHabit({ mode: 'custom', values: { ...customValues, trackAsSkill: true, skillName: 'Scales' } }, 'habit-1'); });
    expect(shared.updateHabit).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills[0].name).toBe('Scales'));
  });

  it('reads again after creating a quest', async () => {
    await ready();
    shared.fetchSkills.mockResolvedValue([skill(), skill({ id: 's2', habitId: 'habit-2', name: 'New' })]);
    await act(async () => { await store!.saveHabit({ mode: 'custom', values: { ...customValues, trackAsSkill: true } }); });
    expect(shared.createHabit).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills).toHaveLength(2));
  });

  it('reads again after the quest is deleted (its skill goes with it)', async () => {
    await ready();
    shared.fetchSkills.mockResolvedValue([]);
    await act(async () => { await store!.deleteQuest('habit-1'); });
    await waitFor(() => expect(store?.skills).toEqual([]));
  });

  it('reads again after an archive', async () => {
    await ready();
    shared.fetchSkills.mockResolvedValue([skill({ xp: 41 })]);
    await act(async () => { await store!.archiveQuest('habit-1'); });
    await waitFor(() => expect(shared.fetchSkills).toHaveBeenCalled());
  });

  it('does not read again after a refused completion', async () => {
    await ready();
    shared.completeHabit.mockRejectedValueOnce(new Error('refused'));
    await act(async () => { await store!.toggleQuest('habit-1'); });
    expect(shared.fetchSkills).not.toHaveBeenCalled();
  });
});

describe('web store skills belong to the account', () => {
  it('never shows another account\'s cached skills', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(skillsQueryKey('user-2'), [skill({ id: 'foreign', name: 'Foreign skill' })]);
    shared.fetchTodayHabits.mockResolvedValue([quest()]);
    shared.fetchSkills.mockResolvedValue([skill()]);
    render(<Harness />);
    expect(store?.skills ?? []).toEqual([]);
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills.map(s => s.name)).toEqual(['Piano']);
  });

  it('clears the skills on sign-out', async () => {
    const view = mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    shared.session = null;
    view.rerender(<Harness />);
    await waitFor(() => expect(store?.skills).toEqual([]));
    expect(store?.skillsReady).toBe(false);
    expect(client.getQueriesData({ queryKey: ['skills'] }).filter(([, data]) => data !== undefined)).toEqual([]);
  });

  it('drops the old account\'s skills when another account signs in on the same device', async () => {
    const view = mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    shared.session = { user: { id: 'user-2' } };
    shared.fetchSkills.mockResolvedValue([skill({ id: 's9', name: 'Second account' })]);
    view.rerender(<Harness />);
    await waitFor(() => expect(store?.skills.map(s => s.name)).toEqual(['Second account']));
    expect(client.getQueryData(skillsQueryKey('user-1'))).toBeUndefined();
  });
});
