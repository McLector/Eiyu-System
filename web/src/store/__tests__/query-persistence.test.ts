// @vitest-environment jsdom

import { QueryClient, dehydrate, type Query } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  QUERY_CACHE_BUSTER,
  QUERY_CACHE_KEY,
  QUERY_CACHE_MAX_AGE,
  clearSavedQueryCache,
  createQueryPersister,
  keepingGoodCopies,
  shouldPersistQuery,
} from '../query-persistence';

// What the web may keep in the browser: only the Board's own reads, only with data, never anything that grants or
// gates something, and a broken storage must never break the app.

function queryFor(key: readonly unknown[], state: Partial<Query['state']> = {}): Query {
  const client = new QueryClient();
  const query = client.getQueryCache().build(client, { queryKey: key });
  query.setState({ ...query.state, ...state });
  return query;
}
const withData = (key: readonly unknown[]) => queryFor(key, { data: [1], status: 'success' });

function persistedCopy(key: readonly unknown[] = ['habits', 'today', 'user-1'], overrides: Partial<PersistedClient> = {}): PersistedClient {
  const client = new QueryClient();
  client.setQueryData(key, [{ id: 'q1' }]);
  return { timestamp: Date.now(), buster: QUERY_CACHE_BUSTER, clientState: dehydrate(client), ...overrides };
}

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the cache settings', () => {
  it('keeps a week, and the key is its own', () => {
    expect(QUERY_CACHE_MAX_AGE).toBe(7 * 24 * 60 * 60 * 1000);
    expect(QUERY_CACHE_KEY).toBe('eiyu-query-cache');
    expect(QUERY_CACHE_BUSTER).toBeTruthy();
  });
});

describe('shouldPersistQuery', () => {
  it.each([
    ['habits', ['habits', 'today', 'user-1']],
    ['backlog', ['backlog', 'user-1']],
    ['longQuests', ['longQuests', 'user-1']],
    ['profile', ['profile', 'user-1']],
    ['stats', ['stats', 'user-1']],
    ['skills', ['skills', 'user-1']],
  ])('keeps the Board read %s', (_name, key) => {
    expect(shouldPersistQuery(withData(key))).toBe(true);
  });

  it.each([
    ['tracker', ['tracker', 'user-1']],
    ['weeklyAllowance', ['weeklyAllowance', 'user-1']],
    ['weeklyReview', ['weeklyReview', 'user-1']],
    ['weeklySummary', ['weeklySummary', 'user-1']],
    ['historyRange', ['historyRange', 'user-1', '2026-05-01', '2026-11-01']],
    ['monthHistory', ['monthHistory', 'user-1', 2026, 11]],
    ['gym-history', ['gym-history', 'user-1', '', 0]],
    ['gym-recent', ['gym-recent', 'user-1']],
  ])('never keeps %s', (_name, key) => {
    expect(shouldPersistQuery(withData(key))).toBe(false);
  });

  it('never keeps a query that has no data yet', () => {
    expect(shouldPersistQuery(queryFor(['habits', 'today', 'user-1']))).toBe(false);
  });

  it('never keeps a key with an unknown or missing name', () => {
    expect(shouldPersistQuery(withData([]))).toBe(false);
    expect(shouldPersistQuery(withData([null, 'user-1']))).toBe(false);
    expect(shouldPersistQuery(withData(['somethingNew', 'user-1']))).toBe(false);
  });

  it('keeps data a failed refresh left in place', () => {
    const failed = queryFor(['habits', 'today', 'user-1'], { data: [1], status: 'error', error: new Error('offline') });
    expect(shouldPersistQuery(failed)).toBe(true);
  });
});

describe('keepingGoodCopies', () => {
  it('saves a failed refresh as good data, without the failure', async () => {
    const saved: PersistedClient[] = [];
    const target = { persistClient: async (c: PersistedClient) => { saved.push(c); }, restoreClient: async () => undefined, removeClient: async () => {} };
    const client = new QueryClient();
    client.setQueryData(['habits', 'today', 'user-1'], [1]);
    const failing = client.getQueryCache().find({ queryKey: ['habits', 'today', 'user-1'] })!;
    failing.setState({ ...failing.state, status: 'error', error: new Error('offline'), fetchFailureCount: 2 });
    await keepingGoodCopies(target).persistClient({ timestamp: 1, buster: '', clientState: dehydrate(client, { shouldDehydrateQuery: () => true }) });
    expect(saved[0].clientState.queries[0].state.status).toBe('success');
    expect(saved[0].clientState.queries[0].state.error).toBeNull();
    expect(saved[0].clientState.queries[0].state.data).toEqual([1]);
  });
});

describe('the browser persister', () => {
  it('saves and restores a copy under its own key', async () => {
    const persister = createQueryPersister();
    await persister.persistClient(persistedCopy());
    await vi.waitFor(() => expect(window.localStorage.getItem(QUERY_CACHE_KEY)).not.toBeNull());
    const restored = await persister.restoreClient();
    expect(restored?.clientState.queries[0].queryKey).toEqual(['habits', 'today', 'user-1']);
  });

  it('restores nothing when there is no saved copy', async () => {
    await expect(createQueryPersister().restoreClient()).resolves.toBeUndefined();
  });

  it('throws away corrupt JSON and restores nothing', async () => {
    window.localStorage.setItem(QUERY_CACHE_KEY, '{not json');
    await expect(createQueryPersister().restoreClient()).resolves.toBeUndefined();
    expect(window.localStorage.getItem(QUERY_CACHE_KEY)).toBeNull();
  });

  it('survives a storage that throws on read', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(createQueryPersister().restoreClient()).resolves.toBeUndefined();
  });

  it('survives a storage that throws on write (private mode, full)', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const persister = createQueryPersister();
    await expect(persister.persistClient(persistedCopy())).resolves.toBeUndefined();
    await new Promise(r => setTimeout(r, 1200));
  });

  it('survives a storage that throws on remove', async () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(createQueryPersister().removeClient()).resolves.toBeUndefined();
    expect(() => clearSavedQueryCache()).not.toThrow();
  });

  it('survives having no localStorage at all', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    const persister = createQueryPersister();
    await expect(persister.restoreClient()).resolves.toBeUndefined();
    await expect(persister.persistClient(persistedCopy())).resolves.toBeUndefined();
    await expect(persister.removeClient()).resolves.toBeUndefined();
    expect(() => clearSavedQueryCache()).not.toThrow();
  });
});

describe('clearSavedQueryCache', () => {
  it('removes the saved copy at once, leaving other keys alone', () => {
    window.localStorage.setItem(QUERY_CACHE_KEY, '{"x":1}');
    window.localStorage.setItem('eiyu-theme', 'dark');
    clearSavedQueryCache();
    expect(window.localStorage.getItem(QUERY_CACHE_KEY)).toBeNull();
    expect(window.localStorage.getItem('eiyu-theme')).toBe('dark');
  });

  it('is fine when there is nothing saved', () => {
    expect(() => clearSavedQueryCache()).not.toThrow();
  });
});
