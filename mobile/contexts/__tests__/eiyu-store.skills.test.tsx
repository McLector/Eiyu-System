import AsyncStorage from '@react-native-async-storage/async-storage';
import { dehydrate, QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider, type PersistedClient } from '@tanstack/react-query-persist-client';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { initialUser, skillsQueryKey, type Quest, type Skill } from '@eiyu/shared';
import { Text } from 'react-native';
import { installExpoNetworkMock } from '@/test-support/install-expo-network-mock';
import { CLASSIFIED, createTrackerMocks, resetTrackerMocks } from '@/test-support/tracker-fixtures';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Skills on the mobile store: read through fetchSkills under the account's key, refreshed after every write that can change
// them, and gone the moment the account changes or signs out. The query cache is saved to the phone, so an entry that
// belongs to another account can come back from storage and must never be shown.

const mockShared = {
  archiveHabit: jest.fn(),
  completeHabitRecovery: jest.fn(),
  createHabit: jest.fn(),
  deleteHabit: jest.fn(),
  fetchAllActiveHabits: jest.fn(),
  fetchBacklogQuests: jest.fn(),
  fetchLongQuests: jest.fn(),
  fetchProfile: jest.fn(),
  fetchSkills: jest.fn(),
  fetchStats: jest.fn(),
  fetchTodayHabits: jest.fn(),
  fetchTodayOneTimeHabits: jest.fn(),
  fetchUpcomingOneTimeHabits: jest.fn(),
  incrementHabitProgress: jest.fn(),
  moveBacklogToOneTime: jest.fn(),
  moveOneTimeToBacklog: jest.fn(),
  restoreHabit: jest.fn(),
  undoCompletion: jest.fn(),
  updateHabit: jest.fn(),
};
const mockCompleteHabit = jest.fn();
const mockNative = {
  cancelAllHabitReminders: jest.fn(),
  cancelHabitReminders: jest.fn(),
  ensureNotificationSetup: jest.fn(),
  inspectNotificationPermissions: jest.fn(),
  notificationPermissionNeverAsked: jest.fn(),
  notifyRecoveryQuestGenerated: jest.fn(),
  requestNotificationPermissions: jest.fn(),
  scheduleHabitReminders: jest.fn(),
  scheduleOneTimeReminder: jest.fn(),
};
const mockPreference = { getNotificationsEnabled: jest.fn(), setNotificationsEnabled: jest.fn() };
const mockNetwork = { getNetworkStateAsync: jest.fn(), addNetworkStateListener: jest.fn() };

const mockTracker = createTrackerMocks();
jest.doMock('@eiyu/shared', () => ({
  ...jest.requireActual('@eiyu/shared'),
  ...mockShared,
  ...mockTracker,
  completeHabit: mockCompleteHabit,
}));
const mockAuth: { session: { user: { id: string } } | null; loading: boolean } = { session: { user: { id: 'user-1' } }, loading: false };
jest.doMock('@/contexts/auth-store', () => ({ useAuth: () => ({ session: mockAuth.session, loading: mockAuth.loading }) }));
jest.doMock('@/lib/notifications', () => ({ ...mockNative, filterReminderRows: jest.requireActual('@/lib/notifications').filterReminderRows }));
jest.doMock('@/lib/notification-prefs', () => mockPreference);
jest.doMock('@/lib/sound-effects-prefs', () => ({
  getSoundEffectsEnabled: jest.fn().mockResolvedValue(false),
  setSoundEffectsEnabled: jest.fn().mockResolvedValue(undefined),
}));
installExpoNetworkMock(mockNetwork);
jest.doMock('expo-audio', () => ({ useAudioPlayer: () => ({ seekTo: jest.fn(), play: jest.fn(), volume: 1 }) }));

const { useEiyu, EiyuProvider } = require('../eiyu-store') as typeof import('../eiyu-store');

const quest = (over: Partial<Quest> = {}): Quest => ({
  id: 'habit-1', name: 'Piano', stat: 'INT', difficulty: 'Medium', easyVersion: 'One scale', description: null,
  questType: 'habit', archived: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], streak: 0, frozen: false,
  completed: false, targetCount: null, progressCount: 0, ...CLASSIFIED, ...over,
});
const skill = (over: Partial<Skill> = {}): Skill => ({ id: 's1', habitId: 'habit-1', name: 'Piano', tracking: true, xp: 40, ...over });

let store: ReturnType<typeof useEiyu> | null = null;
let activeClient: QueryClient | null = null;
function Probe() {
  store = useEiyu();
  return <Text>{store.reminderWarning ?? ''}</Text>;
}

const emptyPersister = { persistClient: async () => undefined, restoreClient: async () => undefined, removeClient: async () => undefined };

/** Mounts through the same provider the app uses; `saved` is what the phone had stored from an earlier run. */
async function mount(quests: Quest[] = [quest()], saved?: QueryClient) {
  activeClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mockShared.fetchTodayHabits.mockResolvedValue(quests);
  const copy: PersistedClient | undefined = saved
    ? { timestamp: Date.now(), buster: '', clientState: dehydrate(saved) }
    : undefined;
  const persister = { ...emptyPersister, restoreClient: async () => (copy ? (JSON.parse(JSON.stringify(copy)) as PersistedClient) : undefined) };
  const tree = () => (
    <PersistQueryClientProvider client={activeClient!} persistOptions={{ persister }}>
      <EiyuProvider><Probe /></EiyuProvider>
    </PersistQueryClientProvider>
  );
  const view = await render(tree());
  return { view, tree };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  resetTrackerMocks(mockTracker);
  store = null;
  mockAuth.session = { user: { id: 'user-1' } };
  mockAuth.loading = false;
  mockShared.fetchSkills.mockResolvedValue([skill()]);
  for (const name of ['archiveHabit', 'deleteHabit', 'restoreHabit', 'undoCompletion', 'updateHabit', 'moveBacklogToOneTime', 'moveOneTimeToBacklog'] as const) {
    mockShared[name].mockResolvedValue(undefined);
  }
  mockShared.completeHabitRecovery.mockResolvedValue('recovered');
  mockShared.createHabit.mockResolvedValue('habit-2');
  mockShared.incrementHabitProgress.mockResolvedValue(0);
  mockCompleteHabit.mockResolvedValue(undefined);
  mockShared.fetchAllActiveHabits.mockResolvedValue([]);
  mockShared.fetchBacklogQuests.mockResolvedValue([]);
  mockShared.fetchLongQuests.mockResolvedValue([]);
  mockShared.fetchProfile.mockResolvedValue({ displayName: 'Test', userClass: 'Ranger', timeZone: 'UTC' });
  mockShared.fetchStats.mockResolvedValue(initialUser.stats);
  mockShared.fetchTodayOneTimeHabits.mockResolvedValue([]);
  mockShared.fetchUpcomingOneTimeHabits.mockResolvedValue([]);
  mockPreference.getNotificationsEnabled.mockResolvedValue(false);
  mockPreference.setNotificationsEnabled.mockResolvedValue(undefined);
  mockNative.cancelAllHabitReminders.mockResolvedValue(undefined);
  mockNative.cancelHabitReminders.mockResolvedValue(undefined);
  mockNative.ensureNotificationSetup.mockResolvedValue(undefined);
  mockNative.inspectNotificationPermissions.mockResolvedValue(true);
  mockNative.notificationPermissionNeverAsked.mockResolvedValue(false);
  mockNative.notifyRecoveryQuestGenerated.mockResolvedValue(undefined);
  mockNative.requestNotificationPermissions.mockResolvedValue(true);
  mockNative.scheduleHabitReminders.mockResolvedValue(undefined);
  mockNative.scheduleOneTimeReminder.mockResolvedValue(undefined);
  mockNetwork.getNetworkStateAsync.mockResolvedValue({ isConnected: true, isInternetReachable: true });
  mockNetwork.addNetworkStateListener.mockImplementation(() => ({ remove: jest.fn() }));
});

afterEach(async () => {
  cleanup();
  await activeClient?.cancelQueries();
  activeClient?.clear();
  activeClient = null;
});

const customValues = {
  name: 'Piano', easyVersion: 'One scale', description: null, questType: 'habit' as const, time: '08:00',
  days: [0, 1, 2, 3, 4, 5, 6], stat: 'INT' as const, difficulty: 'Medium' as const, targetCount: null,
};

describe('mobile store skills read', () => {
  it('reads the skills of the signed-in account and says when they are ready', async () => {
    await mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(mockShared.fetchSkills).toHaveBeenCalledWith('user-1');
    expect(store?.skills).toEqual([skill()]);
    expect(store?.skillsError).toBeNull();
  });

  it('an account with no skills has an empty list, ready, no error', async () => {
    mockShared.fetchSkills.mockResolvedValue([]);
    await mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills).toEqual([]);
    expect(store?.skillsError).toBeNull();
  });

  it('a failed read is not ready, has an error of its own, and does not become a Board error', async () => {
    mockShared.fetchSkills.mockRejectedValue(new Error('boom'));
    await mount();
    await waitFor(() => expect(store?.skillsError).toBeTruthy());
    expect(store?.skillsReady).toBe(false);
    expect(store?.skills).toEqual([]);
    expect(store?.questsError).toBeNull();
    await waitFor(() => expect(store?.user.quests).toHaveLength(1));
  });

  it('retrySkills reads again', async () => {
    mockShared.fetchSkills.mockRejectedValueOnce(new Error('boom'));
    await mount();
    await waitFor(() => expect(store?.skillsError).toBeTruthy());
    await act(async () => { await store!.retrySkills(); });
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills).toEqual([skill()]);
  });
});

describe('mobile store skills stay current', () => {
  async function ready(quests?: Quest[]) {
    await mount(quests);
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    await waitFor(() => expect(store?.tracker).toBeTruthy());
    await waitFor(() => expect(store?.user.quests.length).toBeGreaterThan(0));
    mockShared.fetchSkills.mockClear();
  }

  it('reads again after a confirmed completion', async () => {
    await ready();
    mockShared.fetchSkills.mockResolvedValue([skill({ xp: 60 })]);
    await act(async () => { store!.toggleQuest('habit-1'); });
    await waitFor(() => expect(mockCompleteHabit).toHaveBeenCalled());
    await waitFor(() => expect(store?.skills[0].xp).toBe(60));
  });

  it('reads again after a confirmed undo', async () => {
    await ready([quest({ completed: true })]);
    mockShared.fetchSkills.mockResolvedValue([skill({ xp: 20 })]);
    await act(async () => { store!.toggleQuest('habit-1'); });
    await waitFor(() => expect(mockShared.undoCompletion).toHaveBeenCalled());
    await waitFor(() => expect(store?.skills[0].xp).toBe(20));
  });

  it('reads again after a recovery completion', async () => {
    await ready([quest({ frozen: true })]);
    mockShared.fetchSkills.mockResolvedValue([skill({ xp: 44 })]);
    await act(async () => { store!.completeRecovery('habit-1'); });
    await waitFor(() => expect(mockShared.completeHabitRecovery).toHaveBeenCalled());
    await waitFor(() => expect(store?.skills[0].xp).toBe(44));
  });

  it('reads again after a quest save (a switch or a rename)', async () => {
    await ready();
    mockShared.fetchSkills.mockResolvedValue([skill({ name: 'Scales' })]);
    await act(async () => { await store!.saveHabit({ mode: 'custom', values: { ...customValues, trackAsSkill: true, skillName: 'Scales' } }, 'habit-1'); });
    expect(mockShared.updateHabit).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills[0].name).toBe('Scales'));
  });

  it('reads again after creating a quest', async () => {
    await ready();
    mockShared.fetchSkills.mockResolvedValue([skill(), skill({ id: 's2', habitId: 'habit-2', name: 'New' })]);
    await act(async () => { await store!.saveHabit({ mode: 'custom', values: { ...customValues, trackAsSkill: true } }); });
    expect(mockShared.createHabit).toHaveBeenCalled();
    await waitFor(() => expect(store?.skills).toHaveLength(2));
  });

  it('reads again after the quest is deleted (its skill goes with it)', async () => {
    await ready();
    mockShared.fetchSkills.mockResolvedValue([]);
    await act(async () => { await store!.deleteQuest('habit-1'); });
    await waitFor(() => expect(store?.skills).toEqual([]));
  });

  it('reads again after an archive', async () => {
    await ready();
    await act(async () => { await store!.archiveQuest('habit-1'); });
    await waitFor(() => expect(mockShared.fetchSkills).toHaveBeenCalled());
  });

  it('does not read again after a refused completion', async () => {
    await ready();
    mockCompleteHabit.mockRejectedValueOnce({ message: 'habit habit-1 is not eligible on 2026-10-05' });
    await act(async () => { store!.toggleQuest('habit-1'); });
    await waitFor(() => expect(mockCompleteHabit).toHaveBeenCalled());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(mockShared.fetchSkills).not.toHaveBeenCalled();
  });
});

describe('mobile store skills belong to the account', () => {
  it('never shows another account\'s skills that came back from the phone\'s saved copy', async () => {
    const saved = new QueryClient();
    saved.setQueryData(skillsQueryKey('user-2'), [skill({ id: 'foreign', name: 'Foreign skill' })]);
    await mount([quest()], saved);
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    expect(store?.skills.map(s => s.name)).toEqual(['Piano']);
    await waitFor(() => expect(activeClient!.getQueryData(skillsQueryKey('user-2'))).toBeUndefined());
  });

  it('shows the same account\'s saved skills at once, before the refresh answers', async () => {
    const saved = new QueryClient();
    saved.setQueryData(skillsQueryKey('user-1'), [skill({ name: 'Saved copy' })]);
    mockShared.fetchSkills.mockReturnValue(new Promise(() => undefined));
    await mount([quest()], saved);
    await waitFor(() => expect(store?.skills.map(s => s.name)).toEqual(['Saved copy']));
  });

  it('clears the skills on sign-out', async () => {
    const { view, tree } = await mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    mockAuth.session = null;
    await view.rerender(tree());
    await waitFor(() => expect(store?.skills).toEqual([]));
    expect(store?.skillsReady).toBe(false);
    expect(activeClient!.getQueriesData({ queryKey: ['skills'] }).filter(([, data]) => data !== undefined)).toEqual([]);
  });

  it('drops the old account\'s skills when another account signs in on the same device', async () => {
    const { view, tree } = await mount();
    await waitFor(() => expect(store?.skillsReady).toBe(true));
    resetTrackerMocks(mockTracker, 'user-2');
    mockAuth.session = { user: { id: 'user-2' } };
    mockShared.fetchSkills.mockResolvedValue([skill({ id: 's9', name: 'Second account' })]);
    await view.rerender(tree());
    await waitFor(() => expect(store?.skills.map(s => s.name)).toEqual(['Second account']));
    expect(activeClient!.getQueryData(skillsQueryKey('user-1'))).toBeUndefined();
  });
});
