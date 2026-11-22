import type { Query } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { Persister } from '@tanstack/react-query-persist-client';

/**
 * Saves the Board's reads in the browser so a reload shows the last known quests at once while the fresh answer loads.
 * Mobile does the same on the phone. Nothing here may break the app: a blocked, full or corrupt storage means "no saved
 * copy", never an error.
 */
export const QUERY_CACHE_KEY = 'eiyu-query-cache';
/** A week. The query client's gcTime must be at least this, or a query is dropped from memory before it is saved. */
export const QUERY_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
/** Change this when the shape of a saved read changes: an older copy is then thrown away instead of restored. */
export const QUERY_CACHE_BUSTER = 'web-board-1';

/**
 * Only the reads the Board and its profile card are built from. History, Gym, the weekly review and the tracker
 * capability are read again on every visit: they are large, gate something, or hold AI text a withdrawn choice must not
 * bring back.
 */
const SAVED_READS = new Set(['habits', 'backlog', 'longQuests', 'profile', 'stats', 'skills']);

export function shouldPersistQuery(query: Query): boolean {
  const name = query.queryKey[0];
  return typeof name === 'string' && SAVED_READS.has(name) && query.state.data !== undefined;
}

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

function storage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** localStorage that answers "nothing" instead of throwing (private mode, blocked site data, a full disk). */
const guardedStorage = {
  getItem: (key: string): string | null => { try { return storage()?.getItem(key) ?? null; } catch { return null; } },
  setItem: (key: string, value: string): void => { try { storage()?.setItem(key, value); } catch { /* No saved copy this time. */ } },
  removeItem: (key: string): void => { try { storage()?.removeItem(key); } catch { /* Nothing to remove, or it cannot be. */ } },
};

/** Removes the saved copy at once. The persister's own writes are delayed, so sign-out must not rely on it. */
export function clearSavedQueryCache(): void {
  guardedStorage.removeItem(QUERY_CACHE_KEY);
}

export function createQueryPersister(): Persister {
  const inner = keepingGoodCopies(createAsyncStoragePersister({ storage: guardedStorage, key: QUERY_CACHE_KEY, throttleTime: 1000 }));
  return {
    persistClient: async client => { try { await inner.persistClient(client); } catch { /* Keeping a copy is optional. */ } },
    restoreClient: async () => {
      try { return await inner.restoreClient(); } catch { clearSavedQueryCache(); return undefined; }
    },
    removeClient: async () => { clearSavedQueryCache(); },
  };
}

export const persister = createQueryPersister();
