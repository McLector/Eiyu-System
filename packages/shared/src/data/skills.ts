import { supabase } from '../supabase/client';

export interface Skill {
  id: string;
  /** The daily quest this skill belongs to. A skill is deleted with its quest. */
  habitId: string;
  name: string;
  /** False when the person switched "Track as skill" off: the skill keeps its XP but earns nothing more. */
  tracking: boolean;
  /** Total XP ever earned. Turn it into a level and tier with skillProgress (logic/skills). */
  xp: number;
}

/**
 * The cache key for the skills list. It carries the account id, so a signed-in account never reads another one's cached
 * skills, and a signed-out state has a key of its own that matches no account. Clear the cache on sign-out as the other
 * account-keyed queries do.
 */
export function skillsQueryKey(userId: string | null | undefined): readonly ['skills', string | null] {
  return ['skills', userId ? userId : null] as const;
}

/** The signed-in account's skills, oldest first. Rows are read-only for clients; the database writes them. */
export async function fetchSkills(userId: string): Promise<Skill[]> {
  if (!userId) throw new Error('Sign in to read skills.');
  const { data, error } = await supabase
    .from('skills')
    .select('id, habit_id, name, tracking, xp, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(row => ({
    id: row.id,
    habitId: row.habit_id,
    name: row.name,
    tracking: row.tracking,
    xp: row.xp,
  }));
}
