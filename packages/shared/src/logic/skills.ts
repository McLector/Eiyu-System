import { EASY_XP, FULL_XP, levelProgress } from './eiyu-logic';

/**
 * Skills (P4a). A skill earns exactly what the attribute earns from the same completion (the database writes both from
 * the one completion insert), so this file only turns a skill's stored XP total into a level, a tier and a bar. The level
 * curve is the attribute curve: level N costs 100 + (N-1)*25.
 */
export const SKILL_TIERS = ['Novice', 'Intermediate', 'Advanced', 'Master', 'Legend', 'Transcendent'] as const;
export type SkillTier = (typeof SKILL_TIERS)[number];

export const SKILL_LEVELS_PER_TIER = 10;
export const SKILL_MAX_LEVEL = SKILL_TIERS.length * SKILL_LEVELS_PER_TIER;

/** Total XP at which level 60 begins: the sum of the costs of levels 1 to 59. */
export const SKILL_MAX_XP = (() => {
  let total = 0;
  for (let level = 1; level < SKILL_MAX_LEVEL; level += 1) total += 100 + (level - 1) * 25;
  return total;
})();

export const SKILL_NAME_MAX_LENGTH = 80;

/** XP a completion adds to a skill: the same as the attribute (20 full, 4 easy or recovery). */
export function skillXpForKind(kind: 'full' | 'easy'): number {
  return kind === 'full' ? FULL_XP : EASY_XP;
}

export interface SkillProgress {
  /** 1 to 60. XP past the top stays counted in the database, but the level stops at 60. */
  level: number;
  tier: SkillTier;
  /** 0 to 5. */
  tierIndex: number;
  /** 1 to 10, the level within its tier. */
  levelInTier: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  /** 0 to 1, how full the bar is. At the top it is always 1. */
  fraction: number;
  isMax: boolean;
}

/**
 * Level, tier and bar for a skill's total XP. A negative, fractional, NaN or infinite value is made safe first, and the
 * level is worked out from at most SKILL_MAX_XP, so a huge number can never loop for long. At or above the top the level
 * stays 60 (Transcendent 10) with a full bar.
 */
export function skillProgress(totalXp: number): SkillProgress {
  const xp = Number.isNaN(totalXp) ? 0 : Math.floor(Math.max(0, Math.min(totalXp, SKILL_MAX_XP)));
  const { level, xpIntoLevel, xpForNextLevel } = levelProgress(xp);
  const isMax = level >= SKILL_MAX_LEVEL;
  const cappedLevel = Math.min(level, SKILL_MAX_LEVEL);
  const tierIndex = Math.floor((cappedLevel - 1) / SKILL_LEVELS_PER_TIER);
  // At the top the level has no next level to fill towards, so the bar is full.
  const into = isMax ? xpForNextLevel : xpIntoLevel;
  return {
    level: cappedLevel,
    tier: SKILL_TIERS[tierIndex],
    tierIndex,
    levelInTier: ((cappedLevel - 1) % SKILL_LEVELS_PER_TIER) + 1,
    xpIntoLevel: into,
    xpForNextLevel,
    fraction: isMax ? 1 : xpForNextLevel > 0 ? into / xpForNextLevel : 0,
    isMax,
  };
}

/** A skill name as the server accepts it: trimmed, 1 to 80 characters, not only whitespace. Null when it would be refused. */
export function validSkillName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > SKILL_NAME_MAX_LENGTH) return null;
  return trimmed;
}
