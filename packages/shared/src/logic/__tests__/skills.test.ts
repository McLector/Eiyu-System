import { EASY_XP, FULL_XP, levelProgress } from '../eiyu-logic';
import {
  SKILL_LEVELS_PER_TIER,
  SKILL_MAX_LEVEL,
  SKILL_MAX_XP,
  SKILL_TIERS,
  skillProgress,
  skillXpForKind,
  validSkillName,
} from '../skills';

describe('skill constants', () => {
  it('has six tiers of ten levels, so the top is level 60', () => {
    expect(SKILL_TIERS).toEqual(['Novice', 'Intermediate', 'Advanced', 'Master', 'Legend', 'Transcendent']);
    expect(SKILL_LEVELS_PER_TIER).toBe(10);
    expect(SKILL_MAX_LEVEL).toBe(60);
  });
  it('reaches level 60 at exactly 48,675 total XP on the 100 + (N-1)*25 curve', () => {
    expect(SKILL_MAX_XP).toBe(48675);
    expect(levelProgress(SKILL_MAX_XP).level).toBe(60);
    expect(levelProgress(SKILL_MAX_XP - 1).level).toBe(59);
  });
});

describe('skillXpForKind', () => {
  it('matches the attribute: 20 for a full completion, 4 for an easy one', () => {
    expect(skillXpForKind('full')).toBe(FULL_XP);
    expect(skillXpForKind('easy')).toBe(EASY_XP);
    expect(skillXpForKind('full')).toBe(20);
    expect(skillXpForKind('easy')).toBe(4);
  });
});

describe('skillProgress: level boundaries (the attribute curve)', () => {
  it('starts at level 1 with nothing earned', () => {
    expect(skillProgress(0)).toMatchObject({ level: 1, xpIntoLevel: 0, xpForNextLevel: 100, isMax: false, fraction: 0 });
  });
  it('stays on level 1 at 99 XP and moves to level 2 at exactly 100', () => {
    expect(skillProgress(99)).toMatchObject({ level: 1, xpIntoLevel: 99, xpForNextLevel: 100 });
    expect(skillProgress(100)).toMatchObject({ level: 2, xpIntoLevel: 0, xpForNextLevel: 125 });
  });
  it('costs 125 for level 2, so level 3 starts at 225', () => {
    expect(skillProgress(224).level).toBe(2);
    expect(skillProgress(225).level).toBe(3);
  });
  it('reports a fraction between 0 and 1 inside a level', () => {
    expect(skillProgress(50).fraction).toBeCloseTo(0.5, 5);
  });
  it('treats a negative, fractional, NaN or infinite XP safely', () => {
    expect(skillProgress(-5)).toMatchObject({ level: 1, xpIntoLevel: 0 });
    expect(skillProgress(99.9).level).toBe(1);
    expect(skillProgress(100.9).level).toBe(2);
    expect(skillProgress(Number.NaN)).toMatchObject({ level: 1, xpIntoLevel: 0 });
    expect(skillProgress(Number.POSITIVE_INFINITY)).toMatchObject({ level: 60, isMax: true });
    expect(skillProgress(Number.NEGATIVE_INFINITY).level).toBe(1);
  });
});

describe('skillProgress: tier boundaries', () => {
  // Total XP at which level L begins.
  const xpAtLevel = (level: number) => {
    let total = 0;
    for (let n = 1; n < level; n += 1) total += 100 + (n - 1) * 25;
    return total;
  };
  const cases: [number, string, number][] = [
    [1, 'Novice', 1], [10, 'Novice', 10],
    [11, 'Intermediate', 1], [20, 'Intermediate', 10],
    [21, 'Advanced', 1], [30, 'Advanced', 10],
    [31, 'Master', 1], [40, 'Master', 10],
    [41, 'Legend', 1], [50, 'Legend', 10],
    [51, 'Transcendent', 1], [60, 'Transcendent', 10],
  ];
  it.each(cases)('level %i is %s, level %i within its tier', (level, tier, inTier) => {
    const p = skillProgress(xpAtLevel(level));
    expect(p.level).toBe(level);
    expect(p.tier).toBe(tier);
    expect(p.levelInTier).toBe(inTier);
    expect(p.tierIndex).toBe(SKILL_TIERS.indexOf(tier as never));
  });
  it('one XP short of a level stays in the lower tier', () => {
    expect(skillProgress(xpAtLevel(11) - 1)).toMatchObject({ level: 10, tier: 'Novice' });
    expect(skillProgress(xpAtLevel(51) - 1)).toMatchObject({ level: 50, tier: 'Legend' });
  });
});

describe('skillProgress: the top of the scale', () => {
  it('is level 60, Transcendent 10, with a full bar, exactly at the cap', () => {
    const p = skillProgress(SKILL_MAX_XP);
    expect(p).toMatchObject({ level: 60, tier: 'Transcendent', levelInTier: 10, isMax: true, fraction: 1 });
    expect(p.xpIntoLevel).toBe(p.xpForNextLevel);
  });
  it('is not max one XP below the cap', () => {
    expect(skillProgress(SKILL_MAX_XP - 1)).toMatchObject({ level: 59, isMax: false });
  });
  it('stays at level 60 with a full bar however much more XP is counted', () => {
    for (const xp of [SKILL_MAX_XP + 1, SKILL_MAX_XP + 100000, 2 ** 31 - 1, Number.MAX_SAFE_INTEGER, 1e300]) {
      expect(skillProgress(xp)).toMatchObject({ level: 60, tier: 'Transcendent', levelInTier: 10, isMax: true, fraction: 1 });
    }
  });
  it('returns quickly for a huge value (no unbounded loop)', () => {
    const start = Date.now();
    skillProgress(1e300);
    expect(Date.now() - start).toBeLessThan(200);
  });
});

describe('validSkillName', () => {
  it('trims and accepts a normal name', () => {
    expect(validSkillName('  Running ')).toBe('Running');
  });
  it('refuses blank, whitespace-only and non-string input', () => {
    for (const bad of ['', '   ', '\t\n', null, undefined, 7, {}]) expect(validSkillName(bad as never)).toBeNull();
  });
  it('accepts 80 characters and refuses 81', () => {
    expect(validSkillName('x'.repeat(80))).toBe('x'.repeat(80));
    expect(validSkillName('x'.repeat(81))).toBeNull();
  });
});
