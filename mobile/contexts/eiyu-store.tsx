/**
 * Eiyu store - Phase 3 improvement pass.
 *
 * TanStack Query is now the fetch/cache engine: stale-while-revalidate reads,
 * request dedup, retry, and AsyncStorage persistence (local-first hydrate).
 * The useEiyu() public API below is UNCHANGED from the pre-Phase-3 store -
 * screens consume it exactly as before; only the internals moved.
 *
 * Side-effect orchestration that does not map onto queries lives in effects
 * inside this provider:
 * - frozen-recovery notifications fire only on the transition INTO frozen,
 *   never on cold/hydrated loads (those are seeded silently);
 * - reminder rescheduling follows userId/notificationsEnabled;
 * - the weekly quest chains off freshly loaded stats.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { defaultShouldDehydrateQuery, QueryClient, useIsRestoring, useQuery, useQueryClient, type Query } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { Persister } from '@tanstack/react-query-persist-client';
import * as Network from 'expo-network';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { DEFAULT_PALETTE, initialUser, TRACKER_ACCESS_MESSAGE } from '@eiyu/shared';
import { useAuth } from '@/contexts/auth-store';
import { ThemeContext } from '@/contexts/theme-store';
import { completeHabit, completeHabitRecovery, undoCompletion, incrementHabitProgress } from '@eiyu/shared';
import { rankFromStats } from '@eiyu/shared';
import { formatError } from '@eiyu/shared';
import { accountDateKey, deviceTimeZone, millisecondsUntilNextAccountDay } from '@eiyu/shared';
import {
  applyManualOrder,
  archiveHabit,
  createHabit,
  deleteHabit,
  fetchAllActiveHabits,
  fetchBacklogQuests,
  fetchUpcomingOneTimeHabits,
  fetchTodayHabits,
  hasManualOrder,
  moveBacklogToOneTime,
  moveOneTimeToBacklog,
  reorderQuests as reorderQuestsRequest,
  restoreHabit,
  updateHabit,
  type QuestType,
} from '@eiyu/shared';
import {
  getNotificationsEnabled,
  setNotificationsEnabled as persistNotificationsEnabled,
} from '@/lib/notification-prefs';
import { getSoundEffectsEnabled, setSoundEffectsEnabled as persistSoundEffectsEnabled } from '@/lib/sound-effects-prefs';
import { useCompletionSound } from '@/lib/completion-sound';
import {
  cancelAllHabitReminders,
  ensureNotificationSetup,
  inspectNotificationPermissions,
  notificationPermissionNeverAsked,
  filterReminderRows,
  notifyRecoveryQuestGenerated,
  requestNotificationPermissions,
  scheduleOneTimeReminder,
  scheduleHabitReminders,
} from '@/lib/notifications';
import {
  deleteLongQuest,
  fetchLongQuests,
  reorderLongQuests,
  saveAtomicLongQuest,
  setStageDoneWithReceipt,
  stageNotice,
  type RewardReceipt,
} from '@eiyu/shared';
import {
  copyTrackerRevision,
  prepareDay,
  type ChainEditorInput,
  type HabitEditorInput,
  type TrackerAccess,
  type TrackerTargetSnapshot,
} from '@eiyu/shared';
import { isTrackerTargetGone, isUnansweredTrackerWrite } from '@eiyu/shared';
import {
  TRACKER_MESSAGES,
  readTrackerAccess,
  refreshTrackerAfterFailure,
  safeTrackerErrorKind,
  snapshotOf,
  trackerErrorMessage,
  trackerKey,
  useTrackerAccess,
  writeDenial,
  type TrackedRecord,
} from '@/contexts/tracker-access';
import { newRequestId } from '@/lib/request-id';
import {
  clearTrackerWriteMarker,
  markerAccess,
  readTrackerWriteMarker,
  saveTrackerWriteMarker,
  type TrackerWriteMarker,
} from '@/lib/tracker-write-marker';
import { useWriteQueue } from '@/lib/use-write-queue';
import { useWidgetSnapshot } from '@/lib/use-widget-snapshot';
import {
  applyOverlay,
  FAILURE_MESSAGES,
  isOfflineNetworkFailure,
  syncStateByHabit,
  waitingCount,
  type QueueEntry,
  type SyncState,
} from '@/lib/write-queue';
import { NOTIFICATIONS_NEED_PERMISSION, NOTIFICATIONS_REFUSED } from '@/lib/reminder-warning';
import { createFirstPrepare, FirstPrepareContext } from '@/contexts/first-prepare';
import { fetchProfile, updateProfile } from '@eiyu/shared';
import { fetchStats } from '@eiyu/shared';
import { fetchSkills, skillsQueryKey, type Skill } from '@eiyu/shared';
import { LongQuest, Quest, UserProfile } from '@eiyu/shared';

/** App-wide client - also used by PersistQueryClientProvider in app/_layout.tsx. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Local-first feel: cached data renders instantly, background revalidate
      // happens on mount after a minute. Mutations invalidate explicitly.
      staleTime: 60_000,
      // Must be >= the persister's maxAge (app/_layout) - a query GC'd out of
      // memory before maxAge expires silently drops out of persistence too.
      gcTime: 7 * 24 * 60 * 60 * 1000,
      retry: 1,
    },
  },
});

/**
 * Saves the data a failed refresh left in place, without the failure. Offline, every refresh fails, and the failure says
 * nothing about the data. Saved as failed, the copy would come back carrying an error that JSON has emptied.
 */
export function keepingGoodCopies(target: Persister): Persister {
  return {
    ...target,
    persistClient: client => target.persistClient({
      ...client,
      clientState: {
        ...client.clientState,
        queries: client.clientState.queries.map(query => query.state.status === 'error'
          ? { ...query, state: { ...query.state, status: 'success' as const, error: null, fetchFailureCount: 0, fetchFailureReason: null } }
          : query),
      },
    }),
  };
}

export const persister = keepingGoodCopies(createAsyncStoragePersister({ storage: AsyncStorage }));

/**
 * What the persisted cache may hold. The tracker capability decides what may be written, so a stored copy could restore a
 * grant the person has since withdrawn: it is read from the server on every start and never saved to the device. The same
 * goes for the age band, which comes from a birthday. Anything else with data is kept, even after a failed refresh.
 */
export function shouldPersistQuery(query: Query): boolean {
  if (query.queryKey[0] === 'tracker') return false;
  return defaultShouldDehydrateQuery(query) || query.state.data !== undefined;
}

const habitsTodayKey = (userId?: string) => ['habits', 'today', userId ?? null] as const;
const longQuestsKey = (userId?: string) => ['longQuests', userId ?? null] as const;
const backlogKey = (userId?: string) => ['backlog', userId ?? null] as const;

/**
 * The refresh when the account's day changes: the board first, because reading it runs the server rollover that moves
 * unfinished one-time quests into Backlog; Backlog after it.
 */
export async function invalidateForNewDay(qc: QueryClient, userId: string): Promise<void> {
  await qc.invalidateQueries({ queryKey: habitsTodayKey(userId) }).then(() => qc.invalidateQueries({ queryKey: backlogKey(userId) }));
}

function formatQuestActionError(error: unknown): string {
  return isOfflineNetworkFailure(error)
    ? "You're offline. Your update wasn't saved. Your saved quests are still shown."
    : formatError(error);
}

function formatQuestLoadError(error: unknown, hasCachedData: boolean): string {
  return isOfflineNetworkFailure(error)
    ? hasCachedData
      ? "You're offline. Your saved quests are still shown. Check your connection or retry."
      : "You're offline. Your quests couldn't be loaded. Check your connection or retry."
    : formatError(error);
}
const offlineActionMessage = "You're offline. Your update wasn't saved. Your saved quests are still shown.";

interface EiyuStore {
  user: UserProfile;
  questsLoading: boolean;
  questsError: string | null;
  /** True when a previously loaded quest list is available, including an empty list. */
  questsHaveCachedData: boolean;
  /** Re-fetch today's quests after a load failure (e.g. a transient network/auth error). */
  retryQuests: () => Promise<void>;
  /** The signed-in account's skills (one per daily quest at most); empty until the read succeeds. */
  skills: Skill[];
  /** A skills read has succeeded (a saved copy of this account's counts). A quest form must not guess before this is true. */
  skillsReady: boolean;
  /** Its own error, so a failed skills read never looks like a failed board. */
  skillsError: string | null;
  retrySkills: () => Promise<void>;
  /** Writes made but not yet confirmed by the server, oldest first (the offline queue). */
  syncEntries: QueueEntry[];
  /** True only when the device is known to be offline. */
  syncOffline: boolean;
  /** The tag each quest earns: waiting to sync, being checked, or not saved. Quiet writes have none. */
  syncStates: Map<string, SyncState>;
  /** Changes the Board reports as waiting to sync. */
  syncWaiting: number;
  /** Writes the server refused or that could not land, until dismissed. */
  failedSyncs: QueueEntry[];
  /** Puts a failed write back in line (not one whose day passed). */
  retrySync: (id: string) => Promise<boolean>;
  /** Drops a failed write and refreshes the board to server truth. */
  dismissSync: (id: string) => void;
  /** Full completion if not yet done, undo if already done (R-05, R-07). */
  toggleQuest: (id: string) => void;
  /** Slice 5: adjust a quantity habit's today progress by delta, clamped server-side. */
  adjustProgress: (id: string, delta: number) => void;
  /** R-13: ask the server to resolve the authoritative open recovery window. */
  completeRecovery: (id: string) => void;
  saveHabit: (input: HabitEditorInput, existingId?: string) => Promise<void>;
  /** The signed-in owner's loaded tracker capability; null until it is read (every tracker write is refused meanwhile). */
  tracker: TrackerAccess | null;
  archiveQuest: (id: string) => Promise<void>;
  restoreQuest: (id: string) => Promise<void>;
  deleteQuest: (id: string) => Promise<void>;
  /** Backlog quests: ideas with no date, newest first. */
  backlog: Quest[];
  backlogLoading: boolean;
  /** Backlog to One-time (the server dates it today). */
  moveToOneTime: (id: string) => Promise<void>;
  /** One-time to Backlog (the server refuses it once the quest has a completion). */
  moveToBacklog: (id: string) => Promise<void>;
  /**
   * Manual order (044). `ids` are the unfinished quests of one lane in their new order. The new order shows at once;
   * the server's answer then replaces it, and a refusal puts the old order back. Moves in one lane run in turn.
   */
  reorderQuests: (lane: QuestType, ids: string[]) => Promise<void>;
  /** The same for the Chain list. */
  reorderChains: (ids: string[]) => Promise<void>;
  /**
   * Set once a change held for a processing pause expired after 30 days and was removed from this device (it is no longer in the
   * queue, so the review sheet cannot list it). Plain wording; it never names the quest.
   */
  expiredHoldNotice: string | null;
  dismissExpiredHoldNotice: () => void;
  /** Non-blocking device reminder warning after a successful DB mutation. */
  reminderWarning: string | null;
  /** Retry reminder reconciliation without opening an OS permission prompt. */
  retryReminders: () => Promise<void>;
  /** R-33: toggle one stage's done state; the reward is paid once per request id even if the call is retried. */
  toggleStage: (lqId: string, stageId: string) => void;
  /** Stages with a request in flight. */
  pendingStageIds: string[];
  /** The XP card for the last confirmed stage change (null for a replay or after it is cleared). */
  rewardReceipt: RewardReceipt | null;
  stageRewardNotice: string | null;
  clearStageReward: () => void;
  longQuestsLoading: boolean;
  longQuestsError: string | null;
  /** Re-fetch Long Quests after a load failure. */
  retryLongQuests: () => Promise<void>;
  /** R-32: create or edit a Long Quest with ordered stages. */
  saveLongQuest: (input: ChainEditorInput, existingId?: string) => Promise<void>;
  /** Drop the remembered ids of an unconfirmed save so the next attempt starts fresh (after the user discards it). */
  forgetLongQuestSave: () => void;
  removeLongQuest: (id: string) => Promise<void>;
  /** R-42: global reminder toggle. */
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  soundEffectsEnabled: boolean;
  soundEffectsLoaded: boolean;
  setSoundEffectsEnabled: (enabled: boolean) => Promise<void>;
  /** R-30/R-31: this week's auto-generated quest, null until the first load resolves. */
  saveProfile: (input: { displayName: string; userClass: string }) => Promise<void>;
}

const EiyuContext = createContext<EiyuStore | null>(null);

export function EiyuProvider({ children }: { children: ReactNode }) {
  const { session, loading: authLoading } = useAuth();
  const userId = session?.user.id;
  const qc = useQueryClient();
  // Null in the tests that render the store alone; the app always mounts the theme provider above it.
  const theme = useContext(ThemeContext);

  const [questActionError, setQuestActionError] = useState<string | null>(null);
  const [retryingQuests, setRetryingQuests] = useState(false);
  const [retryingLongQuests, setRetryingLongQuests] = useState(false);
  const [lqActionError, setLqActionError] = useState<string | null>(null);
  const [stageRewardNotice, setStageRewardNotice] = useState<string | null>(null);
  const [expiredHoldNotice, setExpiredHoldNotice] = useState<string | null>(null);
  const [rewardReceipt, setRewardReceipt] = useState<RewardReceipt | null>(null);
  const [pendingStageIds, setPendingStageIds] = useState<string[]>([]);
  const rewardRequests = useRef(new Map<string, string>());
  const definitionRequests = useRef(new Map<string, { id: string; request: string }>());
  const [notificationsEnabled, setNotificationsEnabledState] = useState(true);
  const [notificationPreferenceLoaded, setNotificationPreferenceLoaded] = useState(false);
  const [soundEffectsEnabled, setSoundEffectsEnabledState] = useState(false);
  const [soundEffectsLoaded, setSoundEffectsLoaded] = useState(false);
  const [reminderWarning, setReminderWarning] = useState<string | null>(null);
  const reminderOperation = useRef(0);
  const preferenceOperation = useRef(0);
  const preferenceWriteQueue = useRef<Promise<unknown>>(Promise.resolve());
  const preferenceReadFailed = useRef(false);
  const soundPreferenceOperation = useRef(0);
  const soundPreferenceWriteQueue = useRef<Promise<unknown>>(Promise.resolve());
  const reminderTaskQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [accountDayRevision, setAccountDayRevision] = useState(0);
  const lifecycleRequests = useRef(new Map<string, Promise<void>>());
  const reorderQueues = useRef(new Map<string, Promise<void>>());
  const deletedHabitIds = useRef(new Set<string>());
  const explicitPermissionRequest = useRef(false);
  const activeUserId = useRef(userId);
  const isRestoring = useIsRestoring();
  const savedCopyChecked = useRef(false);
  const creationIds = useRef(new Map<string, string>());
  // Deletes whose answer was never seen: a later 42501 for the same id means the first attempt did land.
  const attemptedDeletes = useRef(new Set<string>());
  const offlineFailurePending = useRef(false);
  const lastConnectivity = useRef<boolean | null>(null);
  const remindersAwaitConnection = useRef(false);
  const [reminderSyncRevision, setReminderSyncRevision] = useState(0);
  const connectivityEventRevision = useRef(0);
  const playCompletionSound = useCompletionSound();

  const trackOfflineFailure = useCallback(async <T,>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (error) {
      if (isOfflineNetworkFailure(error)) offlineFailurePending.current = true;
      throw error;
    }
  }, []);
  const formatTrackedQuestActionError = useCallback((error: unknown): string => {
    if (isOfflineNetworkFailure(error)) offlineFailurePending.current = true;
    return formatQuestActionError(error);
  }, []);

  useEffect(() => {
    let active = true;
    const operation = soundPreferenceOperation.current;
    void getSoundEffectsEnabled().then(enabled => {
      if (!active || soundPreferenceOperation.current !== operation) return;
      setSoundEffectsEnabledState(enabled);
      setSoundEffectsLoaded(true);
    }).catch(() => {
      if (active && soundPreferenceOperation.current === operation) setSoundEffectsLoaded(true);
    });
    return () => { active = false; };
  }, []);

  const trackerQuery = useTrackerAccess(userId);
  const tracker = trackerQuery.data && trackerQuery.data.revision.userId === userId ? trackerQuery.data : null;
  const trackerRef = useRef<TrackerAccess | null>(null);
  trackerRef.current = tracker;
  const writeMarker = useRef<TrackerWriteMarker | null>(null);
  useEffect(() => {
    writeMarker.current = null;
    if (!userId) return undefined;
    let live = true;
    void readTrackerWriteMarker(userId).then(marker => { if (live) writeMarker.current = marker; });
    return () => { live = false; };
  }, [userId]);
  // Every live read replaces the marker, denials included, so a pause is remembered as firmly as a grant.
  const trackerReadAt = trackerQuery.dataUpdatedAt;
  useEffect(() => {
    if (tracker) void saveTrackerWriteMarker(tracker, Date.now());
  }, [tracker, trackerReadAt]);
  // Reminders and the widget only need the two permission bits; keying on them avoids a resync on every access refetch.
  const reminderCanWriteBasic = tracker ? tracker.canWriteBasic : null;
  const reminderCanWriteCustom = tracker ? tracker.canWriteCustom : null;
  const reminderAccess = useMemo(
    () => reminderCanWriteBasic === null || reminderCanWriteCustom === null
      ? null
      : { canWriteBasic: reminderCanWriteBasic, canWriteCustom: reminderCanWriteCustom },
    [reminderCanWriteBasic, reminderCanWriteCustom]
  );

  // Preparation comes first and is never required for reading: a failed or paused preparation still shows history.
  const firstPrepare = useMemo(() => createFirstPrepare(userId), [userId]);
  const firstPrepareRef = useRef(firstPrepare);
  firstPrepareRef.current = firstPrepare;
  const prepareBoard = useCallback(async (owner: string) => {
    try {
      const access = await qc.fetchQuery({ queryKey: trackerKey(owner), queryFn: () => readTrackerAccess(owner), staleTime: 0 });
      if (access.revision.userId !== owner) return;
      const result = await prepareDay(copyTrackerRevision(access.revision));
      if (result.accessChanged) await qc.invalidateQueries({ queryKey: trackerKey(owner) });
    } catch { /* Preparation is optional for reading; the board read below does not depend on it. */ }
    finally { if (firstPrepareRef.current.owner === owner) firstPrepareRef.current.settle(); }
  }, [qc]);

  const habitsQuery = useQuery({
    queryKey: habitsTodayKey(userId),
    queryFn: () => trackOfflineFailure(async () => { await prepareBoard(userId!); return fetchTodayHabits(userId!); }),
    enabled: !!userId,
  });
  // Whatever the board read does (a failure, an answer that needed no fetch), history must not wait for a preparation that is not
  // coming. A cached board shown while the first read is still running does not count: wait until that read goes idle.
  useEffect(() => {
    if (!isRestoring && habitsQuery.status !== 'pending' && habitsQuery.fetchStatus === 'idle') firstPrepare.settle();
  }, [isRestoring, habitsQuery.status, habitsQuery.fetchStatus, firstPrepare]);
  // Read Backlog only after the board read: that read runs the server rollover that can add quests to Backlog.
  const backlogQuery = useQuery({
    queryKey: backlogKey(userId),
    queryFn: () => trackOfflineFailure(() => fetchBacklogQuests(userId!)),
    enabled: !!userId && habitsQuery.isSuccess,
  });
  const profileQuery = useQuery({
    queryKey: ['profile', userId ?? null],
    queryFn: () => trackOfflineFailure(() => fetchProfile(userId!)),
    enabled: !!userId,
  });
  const statsQuery = useQuery({
    queryKey: ['stats', userId ?? null],
    queryFn: () => trackOfflineFailure(() => fetchStats(userId!)),
    enabled: !!userId,
  });
  const longQuestsQuery = useQuery({
    queryKey: longQuestsKey(userId),
    queryFn: () => trackOfflineFailure(() => fetchLongQuests(userId!)),
    enabled: !!userId,
  });
  const skillsQuery = useQuery({
    queryKey: skillsQueryKey(userId),
    queryFn: () => trackOfflineFailure(() => fetchSkills(userId!)),
    enabled: !!userId,
  });
  const skills = useMemo(() => skillsQuery.data ?? [], [skillsQuery.data]);
  const skillsError = skillsQuery.isError && !skillsQuery.isFetching ? formatError(skillsQuery.error) : null;
  /** Every completion path, undo, quest save and delete can change a skill's XP or existence. */
  const invalidateSkills = useCallback(() => qc.invalidateQueries({ queryKey: skillsQueryKey(userId) }), [qc, userId]);
  const retrySkills = useCallback(async () => {
    await qc.refetchQueries({ queryKey: skillsQueryKey(userId), type: 'active' });
  }, [qc, userId]);

  const cachedQuests = useMemo(() => habitsQuery.data ?? [], [habitsQuery.data]);
  const backlog = useMemo(() => backlogQuery.data ?? [], [backlogQuery.data]);
  const questsHaveCachedData = habitsQuery.data !== undefined;
  const longQuests = useMemo(() => longQuestsQuery.data ?? [], [longQuestsQuery.data]);
  const stats = useMemo(() => statsQuery.data ?? initialUser.stats, [statsQuery.data]);
  const profile = profileQuery.data ?? null;

  useEffect(() => {
    if (!userId || !profile?.timeZone) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleNextRollover = () => {
      const delay = millisecondsUntilNextAccountDay(new Date(), profile.timeZone) + 50;
      timer = setTimeout(() => {
        if (!active) return;
        invalidateForNewDay(qc, userId).finally(() => {
          setAccountDayRevision(revision => revision + 1);
          scheduleNextRollover();
        });
      }, delay);
    };
    scheduleNextRollover();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [profile?.timeZone, qc, userId]);

  // A failure in ANY load query must reach the same error+retry UI - deriving
  // from habitsQuery alone silently dropped profile/stats/weekly failures.
  // While a retry is in flight, hide the stale error and show loading -
  // otherwise there is zero visual difference between idle-error and retry.
  const questsLoadError = retryingQuests
    ? undefined
    : [
    habitsQuery.error,
    backlogQuery.error,
    profileQuery.error,
    statsQuery.error,
  ].find((e): e is Error => !!e);
  const questsError = questsLoadError ? formatQuestLoadError(questsLoadError, questsHaveCachedData) : questActionError;
  const longQuestsError = longQuestsQuery.isPending || retryingLongQuests ? null : longQuestsQuery.error ? formatError(longQuestsQuery.error) : lqActionError;

  // Sign-out/account-switch hygiene: no user-scoped query or persisted cache
  // entry may survive into another account's board. No user during the session
  // check means "not known yet", and the saved copy may still be on its way, so
  // nothing is judged until both have arrived.
  useEffect(() => {
    if (authLoading || isRestoring) return;
    const previousUserId = activeUserId.current;
    if (previousUserId && previousUserId !== userId) {
      qc.removeQueries({ predicate: query => query.queryKey.includes(previousUserId) });
      void clearTrackerWriteMarker(previousUserId);
    }
    if (!userId) qc.removeQueries();
    else if (!savedCopyChecked.current) {
      qc.removeQueries({ predicate: query => query.state.data !== undefined && !query.queryKey.includes(userId) });
    }
    savedCopyChecked.current = true;
    activeUserId.current = userId;
    deletedHabitIds.current.clear();
    lifecycleRequests.current.clear();
    creationIds.current.clear();
    attemptedDeletes.current.clear();
    setReminderWarning(null);
  }, [authLoading, isRestoring, qc, userId]);

  useEffect(() => {
    offlineFailurePending.current = false;
    lastConnectivity.current = null;
    remindersAwaitConnection.current = false;
    connectivityEventRevision.current += 1;
    const startingRevision = connectivityEventRevision.current;
    let active = true;
    void Network.getNetworkStateAsync().then(state => {
      if (active && connectivityEventRevision.current === startingRevision) {
        lastConnectivity.current = state.isConnected ?? null;
      }
    }).catch(() => {});
    const subscription = Network.addNetworkStateListener(state => {
      connectivityEventRevision.current += 1;
      const wasOffline = lastConnectivity.current === false;
      lastConnectivity.current = state.isConnected ?? null;
      if (wasOffline && state.isConnected === true && remindersAwaitConnection.current) {
        remindersAwaitConnection.current = false;
        setReminderSyncRevision(revision => revision + 1);
      }
      if (!wasOffline || state.isConnected !== true || !offlineFailurePending.current || !userId) return;
      offlineFailurePending.current = false;
      const habitsRefresh = qc.invalidateQueries(
        { queryKey: habitsTodayKey(userId), refetchType: 'active' },
        { throwOnError: true }
      ).then(() => {
        if (active && activeUserId.current === userId) {
          setQuestActionError(message => message === offlineActionMessage ? null : message);
        }
      });
      return Promise.all([
        habitsRefresh,
        qc.invalidateQueries({ queryKey: backlogKey(userId), refetchType: 'active' }, { throwOnError: true }),
        qc.invalidateQueries({ queryKey: ['profile', userId], refetchType: 'active' }, { throwOnError: true }),
        qc.invalidateQueries({ queryKey: ['stats', userId], refetchType: 'active' }, { throwOnError: true }),
        qc.invalidateQueries({ queryKey: skillsQueryKey(userId), refetchType: 'active' }, { throwOnError: true }),
      ]).catch(() => {});
    });
    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, [qc, userId]);
  // Frozen-recovery notifications (R-41): notify only on the transition into
  // frozen while the app is open. The first observed snapshot of a session -
  // including one restored from the persisted cache - is seeded silently.
  const previouslyFrozenIds = useRef<Set<string>>(new Set());
  const frozenSeeded = useRef(false);

  useEffect(() => {
    previouslyFrozenIds.current = new Set();
    frozenSeeded.current = false;
  }, [userId]);

  useEffect(() => {
    if (!habitsQuery.data) return;
    const newlyFrozen = habitsQuery.data.filter(
      h => h.frozen && !previouslyFrozenIds.current.has(h.id)
    );
    previouslyFrozenIds.current = new Set(habitsQuery.data.filter(h => h.frozen).map(h => h.id));
    if (!frozenSeeded.current) {
      frozenSeeded.current = true;
      return;
    }
    if (notificationsEnabled) {
      newlyFrozen.forEach(h => {
        // Once custom permission is observed denied, a protected quest's own text stays off the lock screen.
        const hideName = reminderAccess !== null && !reminderAccess.canWriteCustom && h.inputKind !== 'basic';
        notifyRecoveryQuestGenerated(hideName ? null : h.name).catch(() => {});
      });
    }
  }, [habitsQuery.data, notificationsEnabled, reminderAccess]);

  const runReminderTask = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const queued = reminderTaskQueue.current.then(task, task);
    reminderTaskQueue.current = queued.catch(() => {});
    return queued;
  }, []);

  const syncAllReminders = useCallback(
    (enabled: boolean, askPermission: boolean | 'first-time' = false) => runReminderTask(async () => {
      if (!userId) return;
      if (!enabled) {
        await cancelAllHabitReminders();
        return;
      }
      // Android requires its notification channel before the permission
      // request. This is also harmless on iOS/web and keeps explicit opt-in
      // aligned with Expo SDK 54's setup order.
      await ensureNotificationSetup();
      let granted = askPermission === true
        ? await requestNotificationPermissions()
        : await inspectNotificationPermissions();
      const neverAsked = !granted && askPermission !== true && await notificationPermissionNeverAsked();
      if (neverAsked && askPermission === 'first-time') granted = await requestNotificationPermissions();
      if (!granted && !(neverAsked && askPermission === false)) {
        await cancelAllHabitReminders();
        throw new Error(NOTIFICATIONS_REFUSED);
      }
      // The rows come before the reset: with no connection the reminders already on the phone are the best copy there is,
      // and they stay until a reconnect can reconcile them.
      let habits: Awaited<ReturnType<typeof fetchAllActiveHabits>>;
      let oneTimeUpcoming: Awaited<ReturnType<typeof fetchUpcomingOneTimeHabits>>;
      try {
        habits = filterReminderRows(await fetchAllActiveHabits(userId), reminderAccess);
        oneTimeUpcoming = filterReminderRows(await fetchUpcomingOneTimeHabits(userId), reminderAccess);
      } catch (err) {
        if (isOfflineNetworkFailure(err)) {
          remindersAwaitConnection.current = true;
          return;
        }
        await cancelAllHabitReminders();
        throw err;
      }
      // Reconciliation always clears stale OS IDs first. An interrupted
      // archive/delete cleanup or an older sync can otherwise leave a removed
      // definition scheduled forever, and a Retry would hide that failure.
      await cancelAllHabitReminders();
      if (!granted) {
        // Never asked, and this sync may not prompt. With nothing to remind about there is nothing to say yet.
        if (habits.length + oneTimeUpcoming.length > 0) throw new Error(NOTIFICATIONS_NEED_PERMISSION);
        return;
      }
      const accountTimeZone = profile?.timeZone ?? deviceTimeZone();
      // The full reset above already removed protected reminders; once custom permission is observed denied they are
      // simply not re-armed. Basic reminders are unaffected.
      await Promise.all(habits.map(h => scheduleHabitReminders(h.id, h, accountTimeZone)));
      // Re-arm upcoming one-time quests, including future dates. The full
      // reset would otherwise erase their existing one-shot reminders.
      await Promise.all(
        oneTimeUpcoming.map(h =>
          scheduleOneTimeReminder(h.id, h, accountTimeZone)
        )
      );
    }),
    [userId, profile?.timeZone, runReminderTask, reminderAccess]
  );

  useEffect(() => {
    let active = true;
    getNotificationsEnabled().then(enabled => {
      if (!active) return;
      preferenceReadFailed.current = false;
      setNotificationsEnabledState(enabled);
      setNotificationPreferenceLoaded(true);
    }).catch(err => {
      if (!active) return;
      preferenceReadFailed.current = true;
      // Default to the safe existing behavior, but make the unavailable
      // preference visible and allow reconciliation to continue.
      setNotificationsEnabledState(true);
      setReminderWarning(`Reminder preference could not be read: ${formatError(err)}`);
      setNotificationPreferenceLoaded(true);
    });
    return () => { active = false; };
  }, []);

  const retryReminders = useCallback(async () => {
    if (!userId || !notificationPreferenceLoaded) return;
    const operation = ++reminderOperation.current;
    setReminderWarning(null);
    let readingPreference = reminderWarning?.startsWith('Reminder preference') ?? false;
    try {
      // A failed preference read/write needs its own reconciliation before
      // scheduling. Otherwise Retry could hide the warning while storage still
      // disagrees with the displayed toggle.
      const enabled = readingPreference
        ? await getNotificationsEnabled()
        : notificationsEnabled;
      preferenceReadFailed.current = false;
      readingPreference = false;
      if (enabled !== notificationsEnabled) setNotificationsEnabledState(enabled);
      await syncAllReminders(enabled, true);
      if (reminderOperation.current === operation) setReminderWarning(null);
    } catch (err) {
      if (reminderOperation.current === operation) {
        const prefix = readingPreference
          ? 'Reminder preference could not be read'
          : 'Reminders could not be updated';
        setReminderWarning(`${prefix}: ${formatError(err)}`);
      }
    }
  }, [userId, notificationPreferenceLoaded, notificationsEnabled, reminderWarning, syncAllReminders]);

  useEffect(() => {
    if (!userId || !notificationPreferenceLoaded || preferenceReadFailed.current) return;
    const shouldRequestPermission = explicitPermissionRequest.current;
    explicitPermissionRequest.current = false;
    void (async () => {
      const operation = ++reminderOperation.current;
      setReminderWarning(null);
      try {
        await syncAllReminders(notificationsEnabled, shouldRequestPermission);
        if (reminderOperation.current === operation) setReminderWarning(null);
      } catch (err) {
        if (reminderOperation.current === operation) {
          setReminderWarning(`Reminders could not be updated: ${formatError(err)}`);
        }
      }
    })();
  }, [userId, notificationsEnabled, notificationPreferenceLoaded, syncAllReminders, accountDayRevision, reminderSyncRevision]);

  const setNotificationsEnabled = useCallback((enabled: boolean) => {
    const operation = ++preferenceOperation.current;
    setReminderWarning(null);
    // Commit device preference before changing the visible toggle or asking
    // for OS permission. Serialize rapid toggles so the newest value wins.
    const write = preferenceWriteQueue.current.then(() => persistNotificationsEnabled(enabled));
    preferenceWriteQueue.current = write.catch(() => {});
    void write.then(() => {
      if (preferenceOperation.current !== operation) return;
      if (enabled && !notificationsEnabled) explicitPermissionRequest.current = true;
      setNotificationsEnabledState(enabled);
    }).catch(err => {
      if (preferenceOperation.current === operation) {
        setReminderWarning(`Reminder preference could not be saved: ${formatError(err)}`);
      }
    });
  }, [notificationsEnabled]);

  const setSoundEffectsEnabled = useCallback(async (enabled: boolean) => {
    const operation = ++soundPreferenceOperation.current;
    const write = soundPreferenceWriteQueue.current.then(() => persistSoundEffectsEnabled(enabled));
    soundPreferenceWriteQueue.current = write.catch(() => {});
    await write;
    if (soundPreferenceOperation.current !== operation) return;
    setSoundEffectsEnabledState(enabled);
    setSoundEffectsLoaded(true);
  }, []);

  const playSuccessfulCompletionSound = useCallback(() => {
    if (soundEffectsEnabled) playCompletionSound();
  }, [soundEffectsEnabled, playCompletionSound]);

  const accountTimeZone = profile?.timeZone ?? deviceTimeZone();

  /** Performs one queued write. Everything is dated with the day it was made on, never today's date at send time. */
  const sendQueuedWrite = useCallback(
    async (entry: QueueEntry): Promise<unknown> => {
      if (!userId) return undefined;
      // The revision and targets were captured when the person acted. A queued write never fetches a newer grant, and an
      // entry that lacks them is not sent (the queue holds it for review, so this is a second line of defence).
      const expected = entry.trackerRevision;
      const targets = entry.trackerTargets;
      if (!expected || !targets || expected.userId !== userId) throw new Error(TRACKER_ACCESS_MESSAGE);
      const stat = qc.getQueryData<Quest[]>(habitsTodayKey(userId))?.find(q => q.id === entry.habitId)?.stat ?? 'STR';
      switch (entry.kind) {
        case 'complete':
          // A duplicate completion (22023) is left to the queue, which settles it once as already recorded.
          await completeHabit(userId, entry.habitId, stat, 'full', expected, targets, entry.accountDate, accountTimeZone);
          return undefined;
        case 'undo':
          await undoCompletion(userId, entry.habitId, stat, expected, targets, accountTimeZone, entry.accountDate);
          return undefined;
        case 'progress':
          return incrementHabitProgress(entry.habitId, entry.accountDate, entry.delta ?? 0, expected, targets);
        case 'recovery':
          return completeHabitRecovery(entry.habitId, expected, targets);
      }
    },
    [userId, qc, accountTimeZone]
  );

  /** A fresh read of today's board, used to settle a write that may already have landed. */
  const readQuestFromServer = useCallback(
    async (habitId: string): Promise<Quest | undefined> => {
      if (!userId) return undefined;
      const fresh = await fetchTodayHabits(userId);
      qc.setQueryData(habitsTodayKey(userId), fresh);
      return fresh.find(q => q.id === habitId);
    },
    [userId, qc]
  );

  /**
   * The server confirmed a write: record it in the cache first so the row cannot flicker back, then refresh. The queue
   * clears the entry right after the synchronous part below, so everything the entry showed on the board (completed, undone,
   * the count, the thaw) has to be in the cache by then; only the refetch is allowed to come after an await.
   */
  const confirmQueuedWrite = useCallback(
    async (entry: QueueEntry, result?: unknown) => {
      if (!userId) return;
      const key = habitsTodayKey(userId);
      const before = qc.getQueryData<Quest[]>(key)?.find(q => q.id === entry.habitId);
      const count = typeof result === 'number' ? result : undefined;
      qc.setQueryData<Quest[]>(key, qs =>
        qs?.map(q => {
          if (q.id !== entry.habitId) return q;
          if (entry.kind === 'complete') return { ...q, completed: true };
          if (entry.kind === 'undo') return { ...q, completed: false };
          if (entry.kind === 'recovery') return { ...q, frozen: false };
          if (entry.kind === 'progress' && count !== undefined && q.targetCount != null) {
            return { ...q, progressCount: count, completed: count >= q.targetCount };
          }
          return q;
        })
      );
      const crossedTarget =
        entry.kind === 'progress' &&
        count !== undefined &&
        before?.targetCount != null &&
        (entry.base ?? 0) < before.targetCount &&
        count >= before.targetCount;
      if (entry.kind === 'complete' || entry.kind === 'recovery' || crossedTarget) playSuccessfulCompletionSound();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['stats', userId] }),
        qc.invalidateQueries({ queryKey: key }),
        invalidateSkills(),
      ]);
      setQuestActionError(null);
    },
    [userId, qc, playSuccessfulCompletionSound, invalidateSkills]
  );

  const reportFailedWrite = useCallback(
    (entry: QueueEntry) => {
      // The Board's not-saved notice reports the reason; here the board just returns to what the server holds.
      if (userId) void qc.invalidateQueries({ queryKey: habitsTodayKey(userId) });
      // An expired hold has left the queue, so that notice cannot list it: say it once here, without the quest name.
      if (entry.failure?.reason === 'hold-expired') setExpiredHoldNotice(FAILURE_MESSAGES['hold-expired']);
    },
    [userId, qc]
  );

  const writeQueue = useWriteQueue({
    userId,
    timeZone: () => profile?.timeZone ?? null,
    send: sendQueuedWrite,
    readQuest: readQuestFromServer,
    onApplied: confirmQueuedWrite,
    onFailed: reportFailedWrite,
  });
  const {
    entries: syncEntries,
    offline: syncOffline,
    enqueue: enqueueWrite,
    flush: flushWrites,
    sweep: sweepWrites,
    retry: retryWrite,
    dismiss: dismissWrite,
  } = writeQueue;

  // The board as the user sees it: server truth plus their unsent writes. The cache itself is never written ahead of
  // the server, so a refetch or the persisted copy cannot hold a change that never landed.
  const today = useMemo(() => accountDateKey(new Date(), accountTimeZone), [accountTimeZone, accountDayRevision]);
  const quests = useMemo(() => applyOverlay(cachedQuests, syncEntries, today), [cachedQuests, syncEntries, today]);
  const syncStates = useMemo(() => syncStateByHabit(syncEntries, syncOffline), [syncEntries, syncOffline]);
  const syncWaiting = useMemo(() => waitingCount(syncEntries, syncOffline), [syncEntries, syncOffline]);
  const failedSyncs = useMemo(() => syncEntries.filter(entry => entry.status === 'failed'), [syncEntries]);

  // The home-screen widget reads a snapshot of this board. It is built from the cache plus unsent writes, dated by when the
  // cache was fetched, and only written once auth, the account zone and the board are all known.
  useWidgetSnapshot({
    authLoading,
    userId,
    accountTimeZone: profile?.timeZone ?? null,
    cachedQuests: habitsQuery.data,
    dataUpdatedAt: habitsQuery.dataUpdatedAt,
    entries: syncEntries,
    palette: theme?.palette ?? DEFAULT_PALETTE,
    mode: theme?.mode ?? 'dark',
    canWriteCustom: reminderCanWriteCustom,
  });

  // The account day ended, or the account zone just became known: judge which writes can still land, then send them.
  const accountZoneKnown = !!profile?.timeZone;
  useEffect(() => {
    if (!accountZoneKnown) return;
    sweepWrites();
    void flushWrites();
  }, [accountDayRevision, accountZoneKnown, profile?.timeZone, sweepWrites, flushWrites]);

  const questsRef = useRef<Quest[]>([]);
  const backlogRef = useRef<Quest[]>([]);
  const longQuestsRef = useRef<LongQuest[]>([]);
  questsRef.current = quests;
  backlogRef.current = backlog;
  longQuestsRef.current = longQuests;
  const findQuest = (id: string) => questsRef.current.find(q => q.id === id) ?? backlogRef.current.find(q => q.id === id);

  /**
   * Decide a write before anything is sent. Copies the revision and builds the target snapshots synchronously from the
   * loaded view models, so a later refresh cannot retarget the request. A known denial throws and nothing is sent.
   */
  const authorize = (kind: 'habit' | 'chain', records: readonly (TrackedRecord & { id: string })[], extra?: (access: TrackerAccess) => string | null) => {
    const access = trackerRef.current;
    const denial = writeDenial(access) ?? (access ? extra?.(access) ?? null : null);
    if (denial || !access) throw new Error(denial ?? TRACKER_ACCESS_MESSAGE);
    const seen = new Set<string>();
    const targets: TrackerTargetSnapshot[] = [];
    for (const record of records) if (!seen.has(record.id)) { seen.add(record.id); targets.push(snapshotOf(kind, record)); }
    return { access, expected: copyTrackerRevision(access.revision), targets };
  };
  const NOT_LOADED = 'That item is not loaded any more. Reload and try again.';
  const habitsOrThrow = (ids: string[]) => ids.map(id => findQuest(id) ?? (() => { throw new Error(NOT_LOADED); })());
  const chainsOrThrow = (ids: string[]) => ids.map(id => longQuestsRef.current.find(q => q.id === id) ?? (() => { throw new Error(NOT_LOADED); })());

  /** After a refused or stale write: re-read access and the lists (never replay), and word the error for people. */
  const afterRefusal = (err: unknown): Error => {
    refreshTrackerAfterFailure(qc, userId, err);
    if (safeTrackerErrorKind(err) === 'access-changed') {
      void qc.invalidateQueries({ queryKey: ['habits'] });
      void qc.invalidateQueries({ queryKey: ['backlog'] });
      void qc.invalidateQueries({ queryKey: longQuestsKey(userId) });
    }
    const message = trackerErrorMessage(err);
    return message ? new Error(message) : err instanceof Error ? err : new Error(formatError(err));
  };

  /**
   * Hands one progress write to the queue with the capability and the record's kind as the person saw them. A known
   * denial is decided here and by the queue; neither stores the label or the action. Returns whether it was accepted.
   * With no live read yet (usually offline at a cold start) the stored marker stands in, for queuing only: the queue
   * checks access again before sending, and the server decides.
   */
  const enqueueTracked = (request: { kind: 'complete' | 'undo' | 'progress' | 'recovery'; habitId: string; delta?: number; base?: number; label: string }, quest: Quest): boolean => {
    const access = trackerRef.current ?? markerAccess(writeMarker.current, userId, Date.now());
    const denial = writeDenial(access);
    if (denial || !access) { setQuestActionError(denial ?? TRACKER_ACCESS_MESSAGE); return false; }
    const accepted = enqueueWrite({ ...request, trackerAccess: access, trackerTargets: [snapshotOf('habit', quest)] });
    if (!accepted) {
      // The queue turned the write away, so what the app holds may be out of date: read the capability again.
      setQuestActionError(TRACKER_MESSAGES.purpose);
      if (userId) void qc.invalidateQueries({ queryKey: trackerKey(userId) });
      return false;
    }
    return true;
  };

  const toggleQuest = useCallback(
    (id: string) => {
      const quest = quests.find(q => q.id === id);
      if (!quest || !userId || !accountZoneKnown) return;
      if (enqueueTracked({ kind: quest.completed ? 'undo' : 'complete', habitId: id, label: quest.name }, quest)) void flushWrites();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quests, userId, accountZoneKnown, enqueueWrite, flushWrites]
  );

  /** Bump a quantity habit's progress by `delta`, clamped. Based on the count the user sees, so taps queue up cleanly. */
  const adjustProgress = useCallback(
    (id: string, delta: number) => {
      const quest = quests.find(q => q.id === id);
      if (!quest || !userId || !accountZoneKnown || quest.targetCount == null) return;
      const base = quest.progressCount;
      const next = Math.max(0, Math.min(quest.targetCount, base + delta));
      if (next === base) return;
      if (enqueueTracked({ kind: 'progress', habitId: id, delta: next - base, base, label: quest.name }, quest)) void flushWrites();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quests, userId, accountZoneKnown, enqueueWrite, flushWrites]
  );

  const completeRecovery = useCallback(
    async (id: string) => {
      const quest = quests.find(q => q.id === id);
      if (!quest || !userId || !accountZoneKnown || !quest.frozen) return;
      if (enqueueTracked({ kind: 'recovery', habitId: id, label: quest.name }, quest)) await flushWrites();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quests, userId, accountZoneKnown, enqueueWrite, flushWrites]
  );

  const dismissExpiredHoldNotice = useCallback(() => setExpiredHoldNotice(null), []);
  // The notice belongs to the account that held the change.
  useEffect(() => { setExpiredHoldNotice(null); }, [userId]);
  const retrySync = useCallback((id: string): Promise<boolean> => retryWrite(id), [retryWrite]);
  const dismissSync = useCallback(
    (id: string) => {
      if (dismissWrite(id) && userId) void qc.invalidateQueries({ queryKey: habitsTodayKey(userId) });
    },
    [dismissWrite, userId, qc]
  );

  const saveHabit = useCallback(
    async (input: HabitEditorInput, existingId?: string) => {
      if (!userId) return;
      if (existingId && deletedHabitIds.current.has(existingId)) {
        throw new Error('This quest was deleted. Close this editor and reload the board.');
      }
      const existing = existingId ? findQuest(existingId) : undefined;
      if (existingId && !existing) throw new Error(NOT_LOADED);
      // Decided and captured before any await; nothing is sent on a known denial.
      const { expected, targets } = authorize('habit', existing ? [existing] : [], () => {
        if (input.mode === 'basic' && existing?.inputKind === 'custom') return 'A quest with custom details cannot go back to basic tracking.';
        return null;
      });
      // One creation id is kept across an uncertain retry so the server never makes two quests from one tap.
      const creationId = existing ? undefined : creationIds.current.get('habit') ?? newRequestId();
      if (creationId) creationIds.current.set('habit', creationId);
      try {
        if (existing && existingId) await updateHabit(existingId, input, expected, targets, existing.name);
        else await createHabit(userId, input, expected, creationId!);
        creationIds.current.delete('habit');
      } catch (err) {
        // A confirmed refusal means nothing was created, so the next attempt starts with a fresh id.
        if (safeTrackerErrorKind(err)) creationIds.current.delete('habit');
        throw afterRefusal(err);
      }
      await qc.invalidateQueries({ queryKey: ['habits'] });
      await qc.invalidateQueries({ queryKey: ['backlog'] });
      await invalidateSkills();
      setQuestActionError(null);
      if (!notificationsEnabled) return;
      const reminderOperationId = ++reminderOperation.current;
      setReminderWarning(null);
      const reminderFailure = (err: unknown) => {
        if (reminderOperation.current === reminderOperationId) {
          setReminderWarning(`Quest saved, but reminders could not be updated: ${formatError(err)}`);
        }
      };
      void syncAllReminders(true, 'first-time').catch(reminderFailure);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, qc, notificationsEnabled, syncAllReminders, invalidateSkills]
  );

  const runLifecycle = useCallback(
    (id: string, operation: 'archive' | 'restore' | 'delete'): Promise<void> => {
      const existing = lifecycleRequests.current.get(id);
      if (existing) return existing;

      const request = (async () => {
        const reminderOperationId = ++reminderOperation.current;
        setReminderWarning(null);
        try {
          const { expected, targets } = authorize('habit', habitsOrThrow([id]));
          if (operation === 'archive') await archiveHabit(id, expected, targets);
          if (operation === 'restore') await restoreHabit(id, expected, targets);
          if (operation === 'delete') {
            try { await deleteHabit(id, expected, targets); } catch (err) {
              // Delete is not idempotent: "target unavailable" after our own unanswered attempt means it already landed.
              const landed = attemptedDeletes.current.has(id) && isTrackerTargetGone(err);
              attemptedDeletes.current.delete(id);
              if (!landed) { if (isUnansweredTrackerWrite(err)) attemptedDeletes.current.add(id); throw err; }
            }
            attemptedDeletes.current.delete(id);
          }
        } catch (err) {
          const shown = afterRefusal(err);
          setQuestActionError(trackerErrorMessage(err) ? shown.message : formatTrackedQuestActionError(err));
          throw shown;
        }

        if (operation === 'delete') {
          deletedHabitIds.current.add(id);
          qc.setQueriesData<Quest[]>({ queryKey: ['habits'] }, rows =>
            rows?.filter(row => row.id !== id)
          );
          qc.setQueriesData<Quest[]>({ queryKey: ['backlog'] }, rows =>
            rows?.filter(row => row.id !== id)
          );
        }
        await Promise.all([qc.invalidateQueries({ queryKey: ['habits'] }), qc.invalidateQueries({ queryKey: ['backlog'] }), invalidateSkills()]);
        setQuestActionError(null);

        // Database success is authoritative. Notification cleanup/rearming is
        // deliberately best-effort and reported separately, so a permission
        // or OS scheduling failure never tells the user the DB action failed.
        try {
          await syncAllReminders(notificationsEnabled);
        } catch (err) {
          if (reminderOperation.current === reminderOperationId) {
            setReminderWarning(`Quest ${operation}d, but reminders could not be updated: ${formatError(err)}`);
          }
        }
      })();

      lifecycleRequests.current.set(id, request);
      request.then(
        () => lifecycleRequests.current.delete(id),
        () => lifecycleRequests.current.delete(id)
      );
      return request;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notificationsEnabled, qc, syncAllReminders, formatTrackedQuestActionError, invalidateSkills]
  );

  const archiveQuest = useCallback((id: string) => runLifecycle(id, 'archive'), [runLifecycle]);
  const restoreQuest = useCallback((id: string) => runLifecycle(id, 'restore'), [runLifecycle]);
  const deleteQuest = useCallback((id: string) => runLifecycle(id, 'delete'), [runLifecycle]);

  const runMove = useCallback(
    (id: string, direction: 'to-one-time' | 'to-backlog'): Promise<void> => {
      const existing = lifecycleRequests.current.get(id);
      if (existing) return existing;

      const request = (async () => {
        const reminderOperationId = ++reminderOperation.current;
        setReminderWarning(null);
        try {
          const { expected, targets } = authorize('habit', habitsOrThrow([id]));
          if (direction === 'to-one-time') await moveBacklogToOneTime(id, expected, targets);
          else await moveOneTimeToBacklog(id, expected, targets);
        } catch (err) {
          const shown = afterRefusal(err);
          setQuestActionError(trackerErrorMessage(err) ? shown.message : formatTrackedQuestActionError(err));
          throw shown;
        }

        await Promise.all([qc.invalidateQueries({ queryKey: ['habits'] }), qc.invalidateQueries({ queryKey: ['backlog'] })]);
        setQuestActionError(null);

        // A quest that left One-time must lose its reminder; like archive, this is best-effort and reported separately.
        try {
          await syncAllReminders(notificationsEnabled);
        } catch (err) {
          if (reminderOperation.current === reminderOperationId) {
            setReminderWarning(`Quest moved, but reminders could not be updated: ${formatError(err)}`);
          }
        }
      })();

      lifecycleRequests.current.set(id, request);
      request.then(
        () => lifecycleRequests.current.delete(id),
        () => lifecycleRequests.current.delete(id)
      );
      return request;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notificationsEnabled, qc, syncAllReminders, formatTrackedQuestActionError]
  );
  const moveToOneTime = useCallback((id: string) => runMove(id, 'to-one-time'), [runMove]);
  const moveToBacklog = useCallback((id: string) => runMove(id, 'to-backlog'), [runMove]);

  /** Runs saves for one list in the order they were asked for; a failed one does not stop the next. */
  const inTurn = useCallback((key: string, run: () => Promise<void>): Promise<void> => {
    const next = (reorderQueues.current.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
    reorderQueues.current.set(key, next);
    const clear = () => { if (reorderQueues.current.get(key) === next) reorderQueues.current.delete(key); };
    next.then(clear, clear);
    return next;
  }, []);

  const reorderQuests = useCallback(
    (lane: QuestType, ids: string[]): Promise<void> => {
      if (!userId) return Promise.resolve();
      let gate: ReturnType<typeof authorize>;
      try { gate = authorize('habit', habitsOrThrow(ids)); } catch (err) { setQuestActionError(formatError(err)); return Promise.reject(err); }
      const { expected, targets } = gate;
      if (lane === 'backlog') {
        qc.setQueryData<Quest[]>(backlogKey(userId), rows => (rows ? applyManualOrder(rows, ids) : rows));
      } else {
        qc.setQueryData<Quest[]>(habitsTodayKey(userId), rows => {
          const laneRows = rows?.filter(row => row.questType === lane) ?? [];
          if (!rows || !hasManualOrder(laneRows)) return rows;
          const placed = new Map(applyManualOrder(laneRows, ids).map(row => [row.id, row]));
          return rows.map(row => placed.get(row.id) ?? row);
        });
      }
      return inTurn(`quests:${lane}`, async () => {
        try {
          await reorderQuestsRequest(lane, ids, expected, targets);
          setQuestActionError(null);
        } catch (err) {
          const shown = afterRefusal(err);
          setQuestActionError(trackerErrorMessage(err) ? shown.message : formatTrackedQuestActionError(err));
          throw shown;
        } finally {
          // The server's numbering replaces the optimistic one; after a refusal this is what puts the old order back.
          await Promise.all([qc.invalidateQueries({ queryKey: ['habits'] }), qc.invalidateQueries({ queryKey: ['backlog'] })]);
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, userId, inTurn, formatTrackedQuestActionError]
  );

  const reorderChains = useCallback(
    (ids: string[]): Promise<void> => {
      if (!userId) return Promise.resolve();
      let gate: ReturnType<typeof authorize>;
      try { gate = authorize('chain', chainsOrThrow(ids)); } catch (err) { setLqActionError(formatError(err)); return Promise.reject(err); }
      const { expected, targets } = gate;
      qc.setQueryData<LongQuest[]>(longQuestsKey(userId), rows => (rows ? applyManualOrder(rows, ids) : rows));
      return inTurn('chains', async () => {
        try {
          await reorderLongQuests(ids, expected, targets);
          setLqActionError(null);
        } catch (err) {
          const shown = afterRefusal(err);
          setLqActionError(formatError(shown));
          throw shown;
        } finally {
          await qc.invalidateQueries({ queryKey: longQuestsKey(userId) });
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, userId, inTurn]
  );

  const retryQuests = useCallback(async () => {
    setQuestActionError(null);
    // Retry EVERY load query - any of them may be the failed one.
    setRetryingQuests(true);
    await Promise.all([
      qc.refetchQueries({ queryKey: habitsTodayKey(userId), type: 'active' }),
      qc.refetchQueries({ queryKey: backlogKey(userId), type: 'active' }),
      qc.refetchQueries({ queryKey: ['profile', userId], type: 'active' }),
      qc.refetchQueries({ queryKey: ['stats', userId], type: 'active' }),
    ]).finally(() => setRetryingQuests(false));
  }, [qc, userId]);

  const retryLongQuests = useCallback(async () => {
    setLqActionError(null);
    setRetryingLongQuests(true);
    try {
      await qc.refetchQueries({ queryKey: longQuestsKey(userId), type: 'active' });
    } finally {
      setRetryingLongQuests(false);
    }
  }, [qc, userId]);

  const stageRequests = useRef(new Set<string>());
  const toggleStage = useCallback(
    async (lqId: string, stageId: string) => {
      const lq = longQuests.find(q => q.id === lqId);
      const stage = lq?.stages.find(s => s.id === stageId);
      if (!stage || !userId || stageRequests.current.has(lqId)) return;
      let gate: ReturnType<typeof authorize>;
      try { gate = authorize('chain', [lq!]); } catch (err) { setLqActionError(formatError(err)); return; }
      const { expected, targets } = gate;
      stageRequests.current.add(lqId);
      const nextDone = !stage.done;
      const key = longQuestsKey(userId);
      setPendingStageIds(ids => [...ids, stageId]);
      // The same request id is reused until the server confirms, so a retry after a dropped reply cannot pay twice.
      const operation = `${stageId}:${nextDone}`;
      const requestId = rewardRequests.current.get(operation) ?? newRequestId();
      rewardRequests.current.set(operation, requestId);
      try {
        const receipt = await setStageDoneWithReceipt(stageId, nextDone, requestId, expected, targets);
        rewardRequests.current.delete(operation);
        qc.setQueryData<LongQuest[]>(key, lqs =>
          lqs?.map(q => q.id === lqId ? { ...q, stages: q.stages.map(s => (s.id === stageId ? { ...s, done: receipt.done } : s)) } : q)
        );
        if (activeUserId.current !== userId) return;
        setLqActionError(null);
        setRewardReceipt(receipt.replayed ? null : receipt);
        setStageRewardNotice(stageNotice(receipt.replayed ? 'replayed' : receipt.changed ? (nextDone ? 'completed' : 'undone') : 'unchanged'));
      } catch (err) {
        const shown = afterRefusal(err);
        if (activeUserId.current === userId) {
          setLqActionError(formatError(shown));
          setStageRewardNotice(null);
        }
      } finally {
        await qc.invalidateQueries({ queryKey: key });
        await qc.invalidateQueries({ queryKey: ['stats', userId] });
        stageRequests.current.delete(lqId);
        setPendingStageIds(ids => ids.filter(id => id !== stageId));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [longQuests, userId, qc]
  );

  const clearStageReward = useCallback(() => {
    setRewardReceipt(null);
    setStageRewardNotice(null);
  }, []);

  const saveLongQuest = useCallback(
    async (input: ChainEditorInput, existingId?: string) => {
      if (!userId) return;
      const existing = existingId ? longQuestsRef.current.find(q => q.id === existingId) : undefined;
      if (existingId && !existing) throw new Error(NOT_LOADED);
      const { expected, targets } = authorize('chain', existing ? [existing] : [], () => {
        if (input.mode === 'basic' && existing?.inputKind === 'custom') return 'A chain with custom details cannot go back to basic tracking.';
        return null;
      });
      // A retry after an unconfirmed save must reuse the quest id and request id; they are dropped only on success.
      const operation = existingId ?? 'new';
      const stable = definitionRequests.current.get(operation) ?? { id: existingId ?? newRequestId(), request: newRequestId() };
      definitionRequests.current.set(operation, stable);
      try {
        await saveAtomicLongQuest(stable.id, stable.request, input, !existingId, expected, targets, existing?.name);
      } catch (err) {
        // A confirmed tracker refusal means nothing was saved, so the next attempt starts with fresh ids.
        if (safeTrackerErrorKind(err)) definitionRequests.current.delete(operation);
        throw afterRefusal(err);
      }
      definitionRequests.current.delete(operation);
      await qc.invalidateQueries({ queryKey: longQuestsKey(userId) });
      setLqActionError(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, qc]
  );

  const forgetLongQuestSave = useCallback(() => { definitionRequests.current.clear(); }, []);

  const removeLongQuest = useCallback(
    async (id: string) => {
      const { expected, targets } = authorize('chain', chainsOrThrow([id]));
      try { await deleteLongQuest(id, expected, targets); } catch (err) { throw afterRefusal(err); }
      await qc.invalidateQueries({ queryKey: longQuestsKey(userId) });
      setLqActionError(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, qc]
  );

  const saveProfile = useCallback(
    async (input: { displayName: string; userClass: string }) => {
      const updated = await updateProfile(input, profile ? {
        displayName: profile.displayName, userClass: profile.userClass,
      } : undefined);
      qc.setQueryData(['profile', userId ?? null], updated);
    },
    [qc, userId, profile]
  );

  const user: UserProfile = useMemo(
    () => ({
      name: profile?.displayName ?? initialUser.name,
      userClass: profile?.userClass ?? initialUser.userClass,
      timeZone: profile?.timeZone ?? deviceTimeZone(),
      rank: rankFromStats(stats),
      stats,
      quests,
      longQuests,
    }),
    [profile, stats, quests, longQuests]
  );

  const value = useMemo<EiyuStore>(
    () => ({
      user,
      // Gate the board until ALL load queries settle - matching the pre-Phase-3
      // Promise.all behavior. Otherwise habits can resolve first and flash the
      // placeholder stats/name from initialUser for a moment.
      questsLoading:
        habitsQuery.isPending ||
        profileQuery.isPending ||
        statsQuery.isPending ||
        retryingQuests,
      retryingLongQuests,
      questsError,
      questsHaveCachedData,
      retryQuests,
      skills,
      skillsReady: skillsQuery.isSuccess,
      skillsError,
      retrySkills,
      syncEntries,
      syncOffline,
      syncStates,
      syncWaiting,
      failedSyncs,
      retrySync,
      dismissSync,
      toggleQuest,
      adjustProgress,
      completeRecovery,
      saveHabit,
      tracker,
      archiveQuest,
      restoreQuest,
      deleteQuest,
      backlog,
      backlogLoading: backlogQuery.isLoading,
      moveToOneTime,
      moveToBacklog,
      reorderQuests,
      reorderChains,
      reminderWarning,
      expiredHoldNotice,
      dismissExpiredHoldNotice,
      retryReminders,
      toggleStage,
      pendingStageIds,
      rewardReceipt,
      stageRewardNotice,
      clearStageReward,
      longQuestsLoading: longQuestsQuery.isPending || retryingLongQuests,
      longQuestsError,
      retryLongQuests,
      saveLongQuest,
      forgetLongQuestSave,
      removeLongQuest,
      notificationsEnabled,
      setNotificationsEnabled,
      soundEffectsEnabled,
      soundEffectsLoaded,
      setSoundEffectsEnabled,
      saveProfile,
    }),
    [
      user,
      habitsQuery.isPending,
      profileQuery.isPending,
      statsQuery.isPending,
      retryingQuests,
      retryingLongQuests,
      questsError,
      questsHaveCachedData,
      retryQuests,
      skills,
      skillsQuery.isSuccess,
      skillsError,
      retrySkills,
      syncEntries,
      syncOffline,
      syncStates,
      syncWaiting,
      failedSyncs,
      retrySync,
      dismissSync,
      toggleQuest,
      adjustProgress,
      completeRecovery,
      saveHabit,
      tracker,
      archiveQuest,
      restoreQuest,
      deleteQuest,
      backlog,
      backlogQuery.isLoading,
      moveToOneTime,
      moveToBacklog,
      reorderQuests,
      reorderChains,
      reminderWarning,
      expiredHoldNotice,
      dismissExpiredHoldNotice,
      retryReminders,
      toggleStage,
      pendingStageIds,
      rewardReceipt,
      stageRewardNotice,
      clearStageReward,
      longQuestsQuery.isPending,
      longQuestsError,
      retryLongQuests,
      saveLongQuest,
      forgetLongQuestSave,
      removeLongQuest,
      notificationsEnabled,
      setNotificationsEnabled,
      soundEffectsEnabled,
      soundEffectsLoaded,
      setSoundEffectsEnabled,
      saveProfile,
    ]
  );

  return <EiyuContext.Provider value={value}><FirstPrepareContext.Provider value={firstPrepare}>{children}</FirstPrepareContext.Provider></EiyuContext.Provider>;
}

export function useEiyu() {
  const ctx = useContext(EiyuContext);
  if (!ctx) throw new Error('useEiyu must be used within EiyuProvider');
  return ctx;
}
