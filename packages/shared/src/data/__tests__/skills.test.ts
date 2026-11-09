import { fetchSkills, skillsQueryKey } from '../skills';
import { supabase } from '../../supabase/client';

jest.mock('../../supabase/client', () => ({ supabase: { from: jest.fn() } }));

/** A chainable Postgrest-builder stand-in that resolves to the given result and records what it was asked to do. */
function chainable(result: { data?: unknown; error: unknown }) {
  const builder: any = {
    select: jest.fn(() => builder),
    eq: jest.fn(() => builder),
    order: jest.fn(() => builder),
    then: (resolve: (v: typeof result) => void) => Promise.resolve(result).then(resolve),
  };
  return builder;
}

describe('skillsQueryKey', () => {
  it('is keyed to the account, so one account never reads another one\'s cache', () => {
    expect(skillsQueryKey('user-1')).toEqual(['skills', 'user-1']);
    expect(skillsQueryKey('user-2')).not.toEqual(skillsQueryKey('user-1'));
  });
  it('has its own signed-out key that matches no account', () => {
    expect(skillsQueryKey(null)).toEqual(['skills', null]);
    expect(skillsQueryKey(undefined)).toEqual(['skills', null]);
    expect(skillsQueryKey('')).toEqual(['skills', null]);
  });
});

describe('fetchSkills', () => {
  beforeEach(() => (supabase.from as jest.Mock).mockReset());

  it('reads only the signed-in account\'s skills and maps the rows', async () => {
    const builder = chainable({
      data: [
        { id: 's1', habit_id: 'h1', name: 'Running', tracking: true, xp: 120, created_at: '2026-11-09T00:00:00Z' },
        { id: 's2', habit_id: 'h2', name: 'Reading', tracking: false, xp: 0, created_at: '2026-11-10T00:00:00Z' },
      ],
      error: null,
    });
    (supabase.from as jest.Mock).mockReturnValue(builder);
    const skills = await fetchSkills('user-1');
    expect(supabase.from).toHaveBeenCalledWith('skills');
    expect(builder.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(skills).toEqual([
      { id: 's1', habitId: 'h1', name: 'Running', tracking: true, xp: 120 },
      { id: 's2', habitId: 'h2', name: 'Reading', tracking: false, xp: 0 },
    ]);
  });

  it('returns an empty list when there are no skills or the data is null', async () => {
    (supabase.from as jest.Mock).mockReturnValue(chainable({ data: [], error: null }));
    expect(await fetchSkills('user-1')).toEqual([]);
    (supabase.from as jest.Mock).mockReturnValue(chainable({ data: null, error: null }));
    expect(await fetchSkills('user-1')).toEqual([]);
  });

  it('throws the database error instead of returning an empty list', async () => {
    const failure = new Error('permission denied');
    (supabase.from as jest.Mock).mockReturnValue(chainable({ data: null, error: failure }));
    await expect(fetchSkills('user-1')).rejects.toBe(failure);
  });

  it('refuses to read without an account id', async () => {
    await expect(fetchSkills('')).rejects.toThrow();
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
