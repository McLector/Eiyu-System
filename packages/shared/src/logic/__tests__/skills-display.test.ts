import type { Skill } from '../../data/skills';
import {
  SKILL_BOARD_LIMIT,
  SKILL_NAME_MAX_LENGTH,
  boardSkills,
  skillNameProblem,
  skillRow,
  skillSaveFields,
  skillsForList,
  skillSummary,
  skillForHabit,
} from '../skills';

const skill = (over: Partial<Skill> = {}): Skill => ({ id: 's1', habitId: 'h1', name: 'Piano', tracking: true, xp: 0, ...over });

describe('skillRow', () => {
  it('names the tier and the level inside it, with the bar numbers', () => {
    const row = skillRow(skill({ xp: 1115 }));
    expect(row).toMatchObject({ name: 'Piano', level: 7, tier: 'Novice', tierLabel: 'Novice 7', paused: false, isMax: false });
    expect(row.xpLabel).toBe('140/250');
    expect(row.fraction).toBeCloseTo(140 / 250);
  });

  it('a new skill is Novice 1 with an empty bar', () => {
    expect(skillRow(skill({ xp: 0 }))).toMatchObject({ level: 1, tierLabel: 'Novice 1', xpLabel: '0/100', fraction: 0 });
  });

  it('marks a paused skill and keeps its level', () => {
    expect(skillRow(skill({ tracking: false, xp: 640 }))).toMatchObject({ paused: true, level: 5 });
  });

  it('shows the second tier from level 11', () => {
    expect(skillRow(skill({ xp: 2125 }))).toMatchObject({ level: 11, tier: 'Intermediate', tierLabel: 'Intermediate 1' });
  });

  it('at level 60 the level and bar stop, and the total XP keeps counting', () => {
    const row = skillRow(skill({ xp: 60000 }));
    expect(row).toMatchObject({ level: 60, tier: 'Transcendent', tierLabel: 'Transcendent 10', isMax: true, fraction: 1 });
    expect(row.xpLabel).toBe('MAX · 60,000');
  });

  it('exactly at the cap is already max', () => {
    expect(skillRow(skill({ xp: 48675 })).isMax).toBe(true);
    expect(skillRow(skill({ xp: 48674 })).isMax).toBe(false);
  });

  it('keeps a very long name whole (screens cut it to fit)', () => {
    const name = 'x'.repeat(SKILL_NAME_MAX_LENGTH);
    expect(skillRow(skill({ name })).name).toBe(name);
  });

  it('survives a nonsense stored XP', () => {
    expect(skillRow(skill({ xp: Number.NaN }))).toMatchObject({ level: 1, fraction: 0 });
    expect(skillRow(skill({ xp: -50 }))).toMatchObject({ level: 1 });
  });
});

describe('boardSkills', () => {
  it('has a limit of three', () => expect(SKILL_BOARD_LIMIT).toBe(3));

  it('returns nothing and no total for an empty list', () => {
    expect(boardSkills([])).toEqual({ shown: [], total: 0, activeCount: 0 });
  });

  it('shows the three tracked skills with the most XP, highest first', () => {
    const list = [
      skill({ id: 'a', name: 'A', xp: 10 }),
      skill({ id: 'b', name: 'B', xp: 500 }),
      skill({ id: 'c', name: 'C', xp: 300 }),
      skill({ id: 'd', name: 'D', xp: 40 }),
    ];
    const out = boardSkills(list);
    expect(out.shown.map(s => s.id)).toEqual(['b', 'c', 'd']);
    expect(out.total).toBe(4);
    expect(out.activeCount).toBe(4);
  });

  it('leaves a paused skill out of the Board block but counts it in the total', () => {
    const list = [skill({ id: 'a', xp: 900, tracking: false }), skill({ id: 'b', xp: 5 })];
    const out = boardSkills(list);
    expect(out.shown.map(s => s.id)).toEqual(['b']);
    expect(out.total).toBe(2);
    expect(out.activeCount).toBe(1);
  });

  it('shows nothing when every skill is paused, but still reports the total', () => {
    expect(boardSkills([skill({ tracking: false })])).toEqual({ shown: [], total: 1, activeCount: 0 });
  });

  it('keeps the original order when XP ties', () => {
    const list = [skill({ id: 'a', xp: 50 }), skill({ id: 'b', xp: 50 }), skill({ id: 'c', xp: 50 })];
    expect(boardSkills(list).shown.map(s => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('does not change the list it was given', () => {
    const list = [skill({ id: 'a', xp: 1 }), skill({ id: 'b', xp: 2 })];
    boardSkills(list);
    expect(list.map(s => s.id)).toEqual(['a', 'b']);
  });
});

describe('skillSummary', () => {
  it('counts skills and paused ones', () => {
    expect(skillSummary([])).toEqual({ total: 0, paused: 0, line: 'No skills yet' });
    expect(skillSummary([skill()])).toEqual({ total: 1, paused: 0, line: '1 skill' });
    expect(skillSummary([skill(), skill({ id: 's2', tracking: false })])).toEqual({ total: 2, paused: 1, line: '2 skills · 1 paused' });
  });
});

describe('skillForHabit', () => {
  it('finds the skill of a quest, or undefined', () => {
    const list = [skill({ id: 'a', habitId: 'h1' }), skill({ id: 'b', habitId: 'h2' })];
    expect(skillForHabit(list, 'h2')?.id).toBe('b');
    expect(skillForHabit(list, 'nope')).toBeUndefined();
    expect(skillForHabit([], 'h1')).toBeUndefined();
    expect(skillForHabit(list, undefined)).toBeUndefined();
  });
});

describe('skillNameProblem', () => {
  it('accepts a blank name (it defaults to the quest name) and a name up to 80 characters', () => {
    expect(skillNameProblem('')).toBeNull();
    expect(skillNameProblem('   ')).toBeNull();
    expect(skillNameProblem('x'.repeat(80))).toBeNull();
  });
  it('refuses a name over 80 characters once trimmed', () => {
    expect(skillNameProblem('x'.repeat(81))).toBe('Skill name must be 80 characters or fewer.');
    expect(skillNameProblem(` ${'x'.repeat(80)} `)).toBeNull();
  });
});

describe('skillSaveFields (what the quest form sends)', () => {
  const base = { isDaily: true, editing: false, skillsReady: true, existing: undefined as Skill | undefined, on: false, nameInput: '' };

  it('sends nothing for a one-time or backlog quest, even when the box was left checked', () => {
    expect(skillSaveFields({ ...base, isDaily: false, on: true, nameInput: 'X' })).toEqual({});
  });

  it('sends nothing for a new daily quest with the box off', () => {
    expect(skillSaveFields(base)).toEqual({});
  });

  it('a new daily quest with the box on asks for a skill, with no name when the field is blank', () => {
    expect(skillSaveFields({ ...base, on: true })).toEqual({ trackAsSkill: true });
    expect(skillSaveFields({ ...base, on: true, nameInput: '   ' })).toEqual({ trackAsSkill: true });
  });

  it('a new daily quest sends the typed name, trimmed', () => {
    expect(skillSaveFields({ ...base, on: true, nameInput: '  Scales  ' })).toEqual({ trackAsSkill: true, skillName: 'Scales' });
  });

  it('never sends a name over 80 characters', () => {
    expect(skillSaveFields({ ...base, on: true, nameInput: 'x'.repeat(81) })).toEqual({ trackAsSkill: true });
  });

  describe('editing', () => {
    const editing = { ...base, editing: true };

    it('sends nothing while the skills have not loaded, so a real skill is never switched off by a form that cannot see it', () => {
      expect(skillSaveFields({ ...editing, skillsReady: false, on: false })).toEqual({});
      expect(skillSaveFields({ ...editing, skillsReady: false, on: true, nameInput: 'X' })).toEqual({});
    });

    it('sends nothing for a quest with no skill and the box left off', () => {
      expect(skillSaveFields({ ...editing })).toEqual({});
    });

    it('turns a skill on for a quest that had none', () => {
      expect(skillSaveFields({ ...editing, on: true })).toEqual({ trackAsSkill: true });
    });

    it('sends nothing when nothing about the skill changed', () => {
      const existing = skill({ name: 'Piano' });
      expect(skillSaveFields({ ...editing, existing, on: true, nameInput: 'Piano' })).toEqual({});
      expect(skillSaveFields({ ...editing, existing, on: true, nameInput: '' })).toEqual({});
      const paused = skill({ tracking: false });
      expect(skillSaveFields({ ...editing, existing: paused, on: false, nameInput: 'Piano' })).toEqual({});
    });

    it('pauses a tracked skill when the box is switched off', () => {
      expect(skillSaveFields({ ...editing, existing: skill(), on: false, nameInput: 'Piano' })).toEqual({ trackAsSkill: false });
    });

    it('resumes a paused skill when the box is switched on', () => {
      expect(skillSaveFields({ ...editing, existing: skill({ tracking: false }), on: true, nameInput: 'Piano' })).toEqual({ trackAsSkill: true });
    });

    it('renames a tracked skill', () => {
      expect(skillSaveFields({ ...editing, existing: skill(), on: true, nameInput: ' Piano scales ' })).toEqual({ trackAsSkill: true, skillName: 'Piano scales' });
    });

    it('does not rename a skill that is being paused', () => {
      expect(skillSaveFields({ ...editing, existing: skill(), on: false, nameInput: 'Other' })).toEqual({ trackAsSkill: false });
    });
  });
});

describe('skillsForList (the Status list)', () => {
  it('lists tracked skills by XP, highest first, then paused skills by XP', () => {
    const list = skillsForList([
      skill({ id: 'p1', xp: 900, tracking: false }),
      skill({ id: 'a', xp: 10 }),
      skill({ id: 'b', xp: 500 }),
      skill({ id: 'p2', xp: 50, tracking: false }),
    ]);
    expect(list.map(item => item.id)).toEqual(['b', 'a', 'p1', 'p2']);
  });

  it('keeps the given order for equal XP, in both groups', () => {
    const list = skillsForList([
      skill({ id: 'x', xp: 5 }), skill({ id: 'y', xp: 5 }),
      skill({ id: 'p', xp: 1, tracking: false }), skill({ id: 'q', xp: 1, tracking: false }),
    ]);
    expect(list.map(item => item.id)).toEqual(['x', 'y', 'p', 'q']);
  });

  it('returns every skill, never more or fewer, and does not change the input', () => {
    const input = [skill({ id: 'a', xp: 1 }), skill({ id: 'b', xp: 2, tracking: false }), skill({ id: 'c', xp: 3 })];
    const copy = input.map(item => ({ ...item }));
    expect(skillsForList(input)).toHaveLength(3);
    expect(input).toEqual(copy);
  });

  it('gives an empty list for no skills', () => {
    expect(skillsForList([])).toEqual([]);
  });
});
