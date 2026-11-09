import { FunctionsHttpError } from '@supabase/supabase-js';

import { generateWeeklySummary } from '../suggestions';
import { supabase } from '../../supabase/client';
import { initCacheAdapter, type CacheAdapter } from '../../cache/adapter';

jest.mock('../../supabase/client', () => ({
  supabase: {
    auth: {getSession: async () => ({data:{session:{user:{id:'owner'},access_token:'inert-owner'}},error:null})},
    rpc: jest.fn(async (name:string) => ({data:name==='get_mailbox_status'
      ? {userId:'owner',version:1,verified:true}
      : {contractVersion:1,userId:'owner',ageVersion:1,mailboxVersion:1,consentVersion:1,authorityVersion:0,
        ageEligible:true,ageConsent:true,aiConsent:true,canReadDebrief:true,canGenerateDebrief:true,authorityState:'not-required'},error:null})),
    functions: {
      invoke: jest.fn(),
    },
  },
}));

function inMemoryCacheAdapter(): CacheAdapter {
  const store = new Map<string, string>();
  return {
    getItem: async key => store.get(key) ?? null,
    setItem: async (key, value) => {
      store.set(key, value);
    },
    removeItem: async key => {
      store.delete(key);
    },
  };
}

const summary=()=>generateWeeklySummary('2026-10-19');
describe('invokeAiProxy error handling (via active weekly-summary entry point)', () => {
  beforeEach(() => {
    (supabase.functions.invoke as jest.Mock).mockClear();
    initCacheAdapter(inMemoryCacheAdapter());
  });

  it("surfaces ai-proxy's own JSON error message instead of the generic SDK one", async () => {
    const fakeResponse = { json: async () => ({ error: 'questName is required' }) };
    (supabase.functions.invoke as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: new FunctionsHttpError(fakeResponse),
    });

    await expect(summary()).rejects.toThrow('questName is required');
  });

  it('falls back to the generic SDK message when the error body is not parseable JSON', async () => {
    const fakeResponse = {
      json: async () => {
        throw new Error('not json');
      },
    };
    (supabase.functions.invoke as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: new FunctionsHttpError(fakeResponse),
    });

    await expect(summary()).rejects.toThrow(
      'Edge Function returned a non-2xx status code'
    );
  });

  it('passes through a non-HTTP error (e.g. network failure) unchanged', async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: new Error('Failed to fetch'),
    });

    await expect(summary()).rejects.toThrow('Failed to fetch');
  });

  it('carries a stable code from the proxy body onto the error, and invents none when there is none', async () => {
    (supabase.functions.invoke as jest.Mock)
      .mockResolvedValueOnce({ data: null, error: new FunctionsHttpError({ json: async () => ({ error: 'You have used both weekly reviews for this week.', code: 'weekly-summary-limit' }) }) })
      .mockResolvedValueOnce({ data: null, error: new FunctionsHttpError({ json: async () => ({ error: 'Your daily AI limit has been reached. Please try again later.' }) }) })
      .mockResolvedValueOnce({ data: null, error: new FunctionsHttpError({ json: async () => ({ error: 'odd', code: 42 }) }) });
    await expect(summary()).rejects.toMatchObject({ message: 'You have used both weekly reviews for this week.', code: 'weekly-summary-limit' });
    const plain = await summary().catch(e => e);
    expect(plain.message).toBe('Your daily AI limit has been reached. Please try again later.');
    expect(plain.code).toBeUndefined();
    const odd = await summary().catch(e => e);
    expect(odd.code).toBeUndefined();
  });
});
