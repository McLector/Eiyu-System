import type { Skill } from '../data/skills';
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

/** The Board card shows at most this many skills, then a View all link. */
export const SKILL_BOARD_LIMIT = 3;

export interface SkillRow {
  id: string;
  habitId: string;
  name: string;
  paused: boolean;
  level: number;
  tier: SkillTier;
  /** "Novice 7": the tier and the level inside it. */
  tierLabel: string;
  /** "140/250" while levelling, "MAX · 60,000" at the top (the total keeps counting there). */
  xpLabel: string;
  fraction: number;
  isMax: boolean;
}

/** Everything a skills list needs to draw one skill, worked out in one place for web and mobile. */
export function skillRow(skill: Skill): SkillRow {
  const progress = skillProgress(skill.xp);
  const total = Number.isFinite(skill.xp) ? Math.max(0, Math.floor(skill.xp)) : 0;
  return {
    id: skill.id,
    habitId: skill.habitId,
    name: skill.name,
    paused: !skill.tracking,
    level: progress.level,
    tier: progress.tier,
    tierLabel: `${progress.tier} ${progress.levelInTier}`,
    xpLabel: progress.isMax ? `MAX · ${total.toLocaleString('en-US')}` : `${progress.xpIntoLevel}/${progress.xpForNextLevel}`,
    fraction: progress.fraction,
    isMax: progress.isMax,
  };
}

/**
 * What the Board card shows: the tracked skills with the most XP (ties keep their order). A paused skill is left out here
 * but counted in `total`, so "View all" can say how many there are.
 */
export function boardSkills(skills: readonly Skill[], limit: number = SKILL_BOARD_LIMIT): { shown: Skill[]; total: number; activeCount: number } {
  const active = skills.filter(skill => skill.tracking);
  const shown = active
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) => b.skill.xp - a.skill.xp || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(entry => entry.skill);
  return { shown, total: skills.length, activeCount: active.length };
}

/**
 * Every skill for the Status list: tracked ones first by XP, highest first, then paused ones by XP. Equal XP keeps the
 * given order, and the input is not changed.
 */
export function skillsForList(skills: readonly Skill[]): Skill[] {
  return skills
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) => Number(!a.skill.tracking) - Number(!b.skill.tracking) || b.skill.xp - a.skill.xp || a.index - b.index)
    .map(entry => entry.skill);
}

export function skillSummary(skills: readonly Skill[]): { total: number; paused: number; line: string } {
  const total = skills.length;
  const paused = skills.filter(skill => !skill.tracking).length;
  const line = total === 0 ? 'No skills yet' : `${total} ${total === 1 ? 'skill' : 'skills'}${paused > 0 ? ` · ${paused} paused` : ''}`;
  return { total, paused, line };
}

export function skillForHabit(skills: readonly Skill[], habitId: string | undefined | null): Skill | undefined {
  return habitId ? skills.find(skill => skill.habitId === habitId) : undefined;
}

/** A blank name is fine (it defaults to the quest name); only a name too long for the server is a problem. */
export function skillNameProblem(input: string): string | null {
  return input.trim().length > SKILL_NAME_MAX_LENGTH ? `Skill name must be ${SKILL_NAME_MAX_LENGTH} characters or fewer.` : null;
}

export interface SkillChoiceInput {
  /** Only a daily quest can be a skill. */
  isDaily: boolean;
  editing: boolean;
  /** The skills read has succeeded. While it has not, an edit cannot know whether the quest already has a skill. */
  skillsReady: boolean;
  existing: Skill | undefined;
  on: boolean;
  nameInput: string;
}

/**
 * The skill fields to add to the quest save. Absent means "leave the skill as it is" (the server's rule), so the form
 * only speaks when something about the skill changed, and never while it cannot see the skill: a form that opened before
 * the skills loaded must not pause a real skill by sending "off".
 */
export function skillSaveFields(input: SkillChoiceInput): { trackAsSkill?: boolean; skillName?: string } {
  if (!input.isDaily) return {};
  const typed = input.nameInput.trim();
  const name = typed !== '' && typed.length <= SKILL_NAME_MAX_LENGTH ? typed : undefined;
  if (input.editing && !input.skillsReady) return {};
  const existing = input.existing;
  if (!existing) return input.on ? { trackAsSkill: true, ...(name ? { skillName: name } : {}) } : {};
  if (!input.on) return existing.tracking ? { trackAsSkill: false } : {};
  const renamed = name !== undefined && name !== existing.name;
  if (existing.tracking && !renamed) return {};
  return { trackAsSkill: true, ...(renamed ? { skillName: name } : {}) };
}
