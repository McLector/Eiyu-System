import * as weekly from '../weekly-summary';
import { generateWeeklySummaryNow, fetchWeeklyReviewAllowance, isWeeklySummaryLimitError, WeeklySummaryLimitError, WEEKLY_SUMMARY_LIMIT_CODE } from '../weekly-summary';
import { supabase } from '../../supabase/client';
import { generateWeeklySummary } from '../../ai/suggestions';

jest.mock('../../ai/suggestions', () => ({
  generateWeeklySummary: jest.fn(async () => 'a fresh paragraph'),
}));
jest.mock('../processing-access', () => ({requireDebriefAccess: jest.fn(async () => ({
  contractVersion: 1, userId: 'user-1', ageVersion: 1, consentVersion: 2, authorityVersion: 0,
  mailboxVersion: 1, ageEligible: true, ageConsent: true, aiConsent: true,
  canReadDebrief: true, canGenerateDebrief: true, authorityState: 'not-required',
}))}));
jest.mock('../mailbox', () => ({ requireMailboxProof: jest.fn(async () => ({ userId: 'user-1', version: 1, verified: true })) }));

jest.mock('../../supabase/client', () => ({
  supabase: {
    auth: {getSession: jest.fn(async () => ({data:{session:{user:{id:'user-1'},access_token:'inert-user-1'}},error:null}))},
    rpc: jest.fn(),
    from: jest.fn(),
  },
}));

/** A chainable Postgrest-builder stand-in that resolves to the given result and records what it was asked to do. */
function chainable(result: { data?: unknown; error: unknown }) {
  const builder: any = {
    select: jest.fn(() => builder),
    eq: jest.fn(() => builder),
    insert: jest.fn(() => builder),
    update: jest.fn(() => builder),
    setHeader: jest.fn(() => builder),
    then: (resolve: (v: typeof result) => void) => Promise.resolve(result).then(resolve),
  };
  return builder;
}

const THURSDAY = new Date('2026-09-03T12:00:00Z'); // the week of Monday 2026-08-31 in UTC

describe('generateWeeklySummaryNow', () => {
  beforeEach(() => {
    (supabase.rpc as jest.Mock).mockReset();
    (supabase.from as jest.Mock).mockReset();
    (generateWeeklySummary as jest.Mock).mockReset();
    (generateWeeklySummary as jest.Mock).mockResolvedValue('a fresh paragraph');
  });

  it('generates once for the current week and updates the saved review', async () => {
    const update = chainable({ data: [{ id: 'row-1' }], error: null });
    (supabase.from as jest.Mock).mockReturnValue(update);

    const result = await generateWeeklySummaryNow('user-1', 'UTC', THURSDAY);

    expect(result).toBe('a fresh paragraph');
    expect(generateWeeklySummary).toHaveBeenCalledTimes(1);
    expect((generateWeeklySummary as jest.Mock).mock.calls[0][0]).toBe('2026-08-31');
    expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ summary: 'a fresh paragraph', age_version: 1, consent_version: 2 }));
    expect(update.insert).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalledWith('reserve_weekly_summary_regen', expect.anything()); // the server counts inside the proxy
  });

  describe('due days are written before the server counts them', () => {
    beforeEach(() => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
      (supabase.from as jest.Mock).mockReturnValue(chainable({ data: [{ id: 'row-1' }], error: null }));
    });

    it('asks the database to write the scheduled days up to today once, before the review is requested', async () => {
      const order: string[] = [];
      (supabase.rpc as jest.Mock).mockImplementation(async (name: string) => { order.push(name); return { data: null, error: null }; });
      (generateWeeklySummary as jest.Mock).mockImplementation(async () => { order.push('generate'); return 'a fresh paragraph'; });

      await generateWeeklySummaryNow('user-1', 'UTC', THURSDAY);

      expect(supabase.rpc).toHaveBeenCalledTimes(1);
      expect(supabase.rpc).toHaveBeenCalledWith('ensure_habit_occurrences', { p_through_date: '2026-09-03' });
      expect(order).toEqual(['ensure_habit_occurrences', 'generate']);
    });

    it('uses the account time zone for today, not the device zone', async () => {
      // 2026-09-03 20:00 UTC is already Friday 2026-09-04 in Manila.
      await generateWeeklySummaryNow('user-1', 'Asia/Manila', new Date('2026-09-03T20:00:00Z'));
      expect(supabase.rpc).toHaveBeenCalledWith('ensure_habit_occurrences', { p_through_date: '2026-09-04' });
    });

    it('still writes the review when that call returns an error', async () => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: new Error('rpc down') });
      await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).resolves.toBe('a fresh paragraph');
      expect(generateWeeklySummary).toHaveBeenCalledTimes(1);
    });

    it('still writes the review when that call throws', async () => {
      (supabase.rpc as jest.Mock).mockRejectedValue(new Error('network'));
      await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).resolves.toBe('a fresh paragraph');
    });

    it('does not touch the database for someone who is not allowed to generate', async () => {
      const access = jest.requireMock('../processing-access').requireDebriefAccess as jest.Mock;
      access.mockRejectedValueOnce(new Error('not allowed'));
      await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).rejects.toThrow('not allowed');
      expect(supabase.rpc).not.toHaveBeenCalled();
      expect(generateWeeklySummary).not.toHaveBeenCalled();
    });
  });

  it('inserts the first review of the week when there is nothing to update', async () => {
    const calls: any[] = [];
    (supabase.from as jest.Mock).mockImplementation(() => {
      const b = chainable(calls.length === 0 ? { data: [], error: null } : { data: null, error: null });
      calls.push(b);
      return b;
    });

    await generateWeeklySummaryNow('user-1', 'UTC', THURSDAY);

    expect(calls[0].update).toHaveBeenCalled();
    expect(calls[1].insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-1', week_start: '2026-08-31', summary: 'a fresh paragraph' }));
  });

  it('falls back to updating when another device saved a first review in the meantime (insert conflict)', async () => {
    const calls: any[] = [];
    const results = [{ data: [], error: null }, { data: null, error: { code: '23505', message: 'duplicate key' } }, { data: [{ id: 'row-1' }], error: null }];
    (supabase.from as jest.Mock).mockImplementation(() => {
      const b = chainable(results[calls.length]);
      calls.push(b);
      return b;
    });

    await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).resolves.toBe('a fresh paragraph');
    expect(calls).toHaveLength(3);
    expect(calls[2].update).toHaveBeenCalledWith(expect.objectContaining({ summary: 'a fresh paragraph' }));
  });

  it('surfaces a failed save without pretending the review was stored', async () => {
    (supabase.from as jest.Mock).mockReturnValue(chainable({ data: null, error: new Error('update failed') }));
    await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).rejects.toThrow('update failed');
  });

  it('writes nothing when the proxy refuses for the weekly limit, and throws the typed limit error', async () => {
    (generateWeeklySummary as jest.Mock).mockRejectedValue(Object.assign(new Error('You have used both weekly reviews for this week.'), { code: WEEKLY_SUMMARY_LIMIT_CODE }));

    const failure = await generateWeeklySummaryNow('user-1', 'UTC', THURSDAY).catch(error => error);

    expect(failure).toBeInstanceOf(WeeklySummaryLimitError);
    expect(failure.message).toBe('You have used both weekly reviews for this week.');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('passes any other generation failure through unchanged and writes nothing', async () => {
    const boom = new Error('The AI request failed. Please try again.');
    (generateWeeklySummary as jest.Mock).mockRejectedValue(boom);

    await expect(generateWeeklySummaryNow('user-1', 'UTC', THURSDAY)).rejects.toBe(boom);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it.each([
    ['Sunday 23:59 in Manila is still the old week', '2026-09-06T15:59:00Z', '2026-08-31'],
    ['Monday 00:00 in Manila is the new week', '2026-09-06T16:00:00Z', '2026-09-07'],
  ])('asks for the week in the account time zone: %s', async (_label, instant, expectedWeek) => {
    (supabase.from as jest.Mock).mockReturnValue(chainable({ data: [{ id: 'row-1' }], error: null }));
    await generateWeeklySummaryNow('user-1', 'Asia/Manila', new Date(instant));
    expect((generateWeeklySummary as jest.Mock).mock.calls[0][0]).toBe(expectedWeek);
  });
});

describe('the weekly review is never generated by opening', () => {
  it('no longer exports a read-or-generate path or the daily regeneration reservation', () => {
    expect((weekly as Record<string, unknown>).fetchOrCreateWeeklySummary).toBeUndefined();
    expect((weekly as Record<string, unknown>).regenerateWeeklySummary).toBeUndefined();
    expect(typeof weekly.fetchSavedWeeklySummary).toBe('function');
  });
});

describe('fetchWeeklyReviewAllowance', () => {
  beforeEach(() => (supabase.rpc as jest.Mock).mockReset());
  const good = { limit: 2, used: 1, remaining: 1, weekStart: '2026-08-31', resetsOn: '2026-09-07' };

  it('reads the count the server keeps', async () => {
    (supabase.rpc as jest.Mock).mockReturnValue(chainable({ data: good, error: null }));
    await expect(fetchWeeklyReviewAllowance()).resolves.toEqual(good);
    expect(supabase.rpc).toHaveBeenCalledWith('get_weekly_review_allowance');
  });

  it('passes a database error through', async () => {
    const err = { code: '42501', message: 'authentication required' };
    (supabase.rpc as jest.Mock).mockReturnValue(chainable({ data: null, error: err }));
    await expect(fetchWeeklyReviewAllowance()).rejects.toBe(err);
  });

  it.each([
    ['null', null],
    ['an array', [good]],
    ['a missing field', { ...good, used: undefined }],
    ['a negative count', { ...good, used: -1 }],
    ['a fractional count', { ...good, used: 0.5 }],
    ['a count above the limit', { ...good, used: 3, remaining: 0 }],
    ['a remaining that does not add up', { ...good, remaining: 2 }],
    ['a zero limit', { ...good, limit: 0, remaining: 0, used: 0 }],
    ['a text count', { ...good, used: '1' }],
    ['a reset day that is not a date', { ...good, resetsOn: 'next monday' }],
    ['a week that is not a date', { ...good, weekStart: 12 }],
  ])('refuses %s instead of showing a made-up count', async (_label, data) => {
    (supabase.rpc as jest.Mock).mockReturnValue(chainable({ data, error: null }));
    await expect(fetchWeeklyReviewAllowance()).rejects.toThrow(/weekly review count/i);
  });
});

describe('isWeeklySummaryLimitError', () => {
  it('recognises the typed error and the stable code', () => {
    expect(isWeeklySummaryLimitError(new WeeklySummaryLimitError())).toBe(true);
    expect(isWeeklySummaryLimitError(Object.assign(new Error('reworded'), { code: WEEKLY_SUMMARY_LIMIT_CODE }))).toBe(true);
    expect(isWeeklySummaryLimitError({ code: WEEKLY_SUMMARY_LIMIT_CODE })).toBe(true);
  });

  it('does not take other refusals for the limit, whatever their wording', () => {
    expect(isWeeklySummaryLimitError(Object.assign(new Error('weekly limit reached'), { code: 'P0001' }))).toBe(false);
    expect(isWeeklySummaryLimitError(Object.assign(new Error('requested week is not the current account week'), { code: 'P0001' }))).toBe(false);
    expect(isWeeklySummaryLimitError(new Error('Your daily AI limit has been reached. Please try again later.'))).toBe(false);
    expect(isWeeklySummaryLimitError(new Error('Network request failed'))).toBe(false);
  });

  it.each([[null], [undefined], ['text'], [42], [[]], [true]])('is false for %p', value => {
    expect(isWeeklySummaryLimitError(value)).toBe(false);
  });
});
