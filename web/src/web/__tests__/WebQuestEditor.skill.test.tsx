// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { initialUser, type Quest, type Skill } from '@eiyu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The "Track as skill" row on the quest form: daily quests only, and it never speaks about a skill it cannot see.

const store = vi.hoisted(() => ({ useEiyu: vi.fn(), saveHabit: vi.fn(), retrySkills: vi.fn() }));
vi.mock('../../store/eiyu-store', () => ({ useEiyu: store.useEiyu }));

import WebQuestEditor from '../WebQuestEditor';
import { trackerAccess } from '../../test/tracker-fixtures';

afterEach(cleanup);

const habit: Quest = {
  id: 'q1', name: 'Piano', stat: 'INT', difficulty: 'Medium', easyVersion: 'One scale', description: null,
  questType: 'habit', archived: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], streak: 0, frozen: false,
  completed: false, targetCount: null, progressCount: 0, inputKind: 'custom', canWrite: true,
};
const skill = (over: Partial<Skill> = {}): Skill => ({ id: 's1', habitId: 'q1', name: 'Piano', tracking: true, xp: 40, ...over });

function mountStore(over: { skills?: Skill[]; skillsReady?: boolean; skillsError?: string | null } = {}) {
  store.useEiyu.mockReturnValue({
    tracker: trackerAccess(),
    user: { ...initialUser, timeZone: 'UTC', quests: [], longQuests: [] },
    saveHabit: store.saveHabit, archiveQuest: vi.fn(), restoreQuest: vi.fn(), deleteQuest: vi.fn(),
    skills: over.skills ?? [], skillsReady: over.skillsReady ?? true, skillsError: over.skillsError ?? null, retrySkills: store.retrySkills,
  });
}

const row = () => screen.queryByRole('switch', { name: 'Track as skill' });
const nameField = () => screen.queryByLabelText('Skill name');
const saved = () => store.saveHabit.mock.calls[0][0].values as Record<string, unknown>;

async function fillNewDaily(name = 'Read every day') {
  fireEvent.change(screen.getByPlaceholderText('e.g. Morning run for 30 min'), { target: { value: name } });
  fireEvent.change(screen.getByPlaceholderText('e.g. Walk for 10 min instead'), { target: { value: 'Read one page' } });
}
async function save(label: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  await waitFor(() => expect(store.saveHabit).toHaveBeenCalled());
}

beforeEach(() => {
  store.saveHabit.mockReset().mockResolvedValue(undefined);
  store.retrySkills.mockReset().mockResolvedValue(undefined);
  mountStore();
});

describe('the Track as skill row', () => {
  it('is on a daily quest, off by default, with the help line and no name field yet', () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    expect(row()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/earns xp on every completion, same as the attribute/i)).toBeInTheDocument();
    expect(nameField()).toBeNull();
  });

  it.each(['one_time', 'backlog'] as const)('is not offered on a %s quest', type => {
    render(<WebQuestEditor initialType={type} onClose={vi.fn()} />);
    expect(row()).toBeNull();
    expect(nameField()).toBeNull();
  });

  it('shows the name field only while the switch is on, with the quest name as its placeholder', () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Morning run for 30 min'), { target: { value: 'Read every day' } });
    fireEvent.click(row()!);
    expect(row()).toHaveAttribute('aria-checked', 'true');
    expect(nameField()).toHaveAttribute('placeholder', 'Read every day');
    fireEvent.click(row()!);
    expect(nameField()).toBeNull();
  });
});

describe('saving a new daily quest', () => {
  it('sends nothing about skills while the switch is off', async () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    await fillNewDaily();
    await save('CREATE QUEST');
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the choice and no name when the name is left blank (the server uses the quest name)', async () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    await fillNewDaily();
    fireEvent.click(row()!);
    await save('CREATE QUEST');
    expect(saved()).toMatchObject({ trackAsSkill: true });
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the typed skill name, trimmed', async () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    await fillNewDaily();
    fireEvent.click(row()!);
    fireEvent.change(nameField()!, { target: { value: '  Piano  ' } });
    await save('CREATE QUEST');
    expect(saved()).toMatchObject({ trackAsSkill: true, skillName: 'Piano' });
  });

  it('sends nothing about skills once the type is changed to 1-Time, even if the switch was on', async () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    fireEvent.click(row()!);
    fireEvent.click(screen.getByRole('button', { name: '1-Time' }));
    expect(row()).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('e.g. Morning run for 30 min'), { target: { value: 'Call the bank' } });
    await save('CREATE QUEST');
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('does not wait for the skills read: a brand new quest has nothing to be wrong about', () => {
    mountStore({ skillsReady: false });
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    expect(row()).toBeEnabled();
  });
});

describe('a skill name that is too long', () => {
  it('shows the message beside the field and blocks the save, then allows it again once shortened', () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Morning run for 30 min'), { target: { value: 'Read every day' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Walk for 10 min instead'), { target: { value: 'Read one page' } });
    fireEvent.click(row()!);
    fireEvent.change(nameField()!, { target: { value: 'x'.repeat(81) } });
    expect(screen.getByText('Skill name must be 80 characters or fewer.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CREATE QUEST' })).toBeDisabled();
    fireEvent.change(nameField()!, { target: { value: 'x'.repeat(80) } });
    expect(screen.queryByText(/80 characters or fewer/)).toBeNull();
    expect(screen.getByRole('button', { name: 'CREATE QUEST' })).toBeEnabled();
  });

  it('does not block the save while the switch is off, whatever was typed before', () => {
    render(<WebQuestEditor initialType="habit" onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Morning run for 30 min'), { target: { value: 'Read every day' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Walk for 10 min instead'), { target: { value: 'Read one page' } });
    fireEvent.click(row()!);
    fireEvent.change(nameField()!, { target: { value: 'x'.repeat(200) } });
    fireEvent.click(row()!);
    expect(screen.getByRole('button', { name: 'CREATE QUEST' })).toBeEnabled();
  });
});

describe('editing a quest that already has a skill', () => {
  it('shows it on, with its own name, and sends nothing when nothing about the skill changed', async () => {
    mountStore({ skills: [skill({ name: 'Keys' })] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toHaveAttribute('aria-checked', 'true');
    expect(nameField()).toHaveValue('Keys');
    expect(screen.getByText(/switch off to pause: it keeps its level/i)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Walk for 10 min instead'), { target: { value: 'Two scales' } });
    await save('SAVE CHANGES');
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the new name when it is renamed', async () => {
    mountStore({ skills: [skill()] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    fireEvent.change(nameField()!, { target: { value: 'Scales' } });
    await save('SAVE CHANGES');
    expect(saved()).toMatchObject({ trackAsSkill: true, skillName: 'Scales' });
  });

  it('pauses it when switched off', async () => {
    mountStore({ skills: [skill()] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    fireEvent.click(row()!);
    await save('SAVE CHANGES');
    expect(saved()).toMatchObject({ trackAsSkill: false });
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('shows a paused skill as off and resumes it when switched on', async () => {
    mountStore({ skills: [skill({ tracking: false })] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(row()!);
    await save('SAVE CHANGES');
    expect(saved()).toMatchObject({ trackAsSkill: true });
  });

  it('turns one on for a quest that never had a skill', async () => {
    mountStore({ skills: [] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(row()!);
    await save('SAVE CHANGES');
    expect(saved()).toMatchObject({ trackAsSkill: true });
  });

  it('another quest\'s skill is not shown on this quest', () => {
    mountStore({ skills: [skill({ habitId: 'other', name: 'Not mine' })] });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toHaveAttribute('aria-checked', 'false');
  });
});

describe('editing before the skills are known', () => {
  it('disables the switch with a loading hint, and a save sends nothing about skills (it can never pause a real skill)', async () => {
    mountStore({ skills: [], skillsReady: false });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toBeDisabled();
    expect(screen.getByText('Skills are still loading.')).toBeInTheDocument();
    await save('SAVE CHANGES');
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('after a failed read, says so and offers a retry that reads again', () => {
    mountStore({ skills: [], skillsReady: false, skillsError: 'Network request failed' });
    render(<WebQuestEditor editingQuest={habit} onClose={vi.fn()} />);
    expect(row()).toBeDisabled();
    expect(screen.queryByText('Skills are still loading.')).toBeNull();
    expect(screen.getByText(/could not load skills/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(store.retrySkills).toHaveBeenCalled();
  });
});
