// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { initialUser, type Skill } from '@eiyu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The skills block on the Board's profile card: name and level only, the top three tracked skills, then View all.

const store = vi.hoisted(() => ({ useEiyu: vi.fn() }));
vi.mock('../../store/eiyu-store', () => ({ useEiyu: store.useEiyu }));

import WebBoard from '../WebBoard';

afterEach(cleanup);

const skill = (id: string, over: Partial<Skill> = {}): Skill => ({ id, habitId: `h-${id}`, name: `Skill ${id}`, tracking: true, xp: 0, ...over });

function renderBoard(skillState: { skills?: Skill[]; skillsReady?: boolean } = {}, onViewSkills = vi.fn()) {
  store.useEiyu.mockReturnValue({
    user: { ...initialUser, timeZone: 'UTC', rank: 'E', quests: [], longQuests: [] },
    questsLoading: false, questsError: null, retryQuests: vi.fn(), toggleQuest: vi.fn(),
    adjustProgress: vi.fn(), completeRecovery: vi.fn(), archiveQuest: vi.fn(), deleteQuest: vi.fn(),
    skills: skillState.skills ?? [], skillsReady: skillState.skillsReady ?? true, skillsError: null, retrySkills: vi.fn(),
  });
  render(<WebBoard onNewQuest={vi.fn()} onEditQuest={vi.fn()} onViewSkills={onViewSkills} darkMode />);
  return onViewSkills;
}
const block = () => screen.queryByRole('region', { name: 'Skills' });
const rows = () => within(block()!).queryAllByRole('listitem');

describe('Board skills block', () => {
  beforeEach(() => store.useEiyu.mockReset());

  it('shows the three tracked skills with the most XP, highest first, with name and level only', () => {
    renderBoard({ skills: [skill('a', { xp: 10 }), skill('b', { xp: 500 }), skill('c', { xp: 30 }), skill('d', { xp: 100 })] });
    expect(rows().map(row => row.textContent)).toEqual([
      expect.stringMatching(/^Skill bLv\.\d+$/), expect.stringMatching(/^Skill dLv\.\d+$/), expect.stringMatching(/^Skill cLv\.\d+$/),
    ]);
    expect(within(block()!).queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('button', { name: 'View all 4' })).toBeInTheDocument();
  });

  it('shows level 1 for a fresh skill and caps the level at 60 however much XP it has', () => {
    renderBoard({ skills: [skill('new', { xp: 0 }), skill('max', { xp: 5_000_000 })] });
    const text = rows().map(row => row.textContent);
    expect(text).toContain('Skill maxLv.60');
    expect(text).toContain('Skill newLv.1');
  });

  it('leaves a paused skill out of the rows but counts it in View all', () => {
    renderBoard({ skills: [skill('a', { xp: 10 }), skill('p', { xp: 999, tracking: false }), skill('c', { xp: 5 })] });
    expect(rows().map(row => row.textContent?.replace(/Lv\.\d+$/, ''))).toEqual(['Skill a', 'Skill c']);
    expect(screen.getByRole('button', { name: 'View all 3' })).toBeInTheDocument();
  });

  it('with skills that are all paused, keeps the block, shows no rows, and still offers View all', () => {
    renderBoard({ skills: [skill('p', { tracking: false }), skill('q', { tracking: false })] });
    expect(block()).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
    expect(screen.queryByText(/none yet/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'View all 2' })).toBeInTheDocument();
  });

  it('with no skills, shows one muted invite line and no View all', () => {
    renderBoard({ skills: [] });
    expect(screen.getByText('None yet. Switch on Track as skill when you edit a daily quest.')).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /view all/i })).toBeNull();
  });

  it('shows nothing about skills until they have loaded, so an account that has some never sees the invite line', () => {
    renderBoard({ skills: [], skillsReady: false });
    expect(block()).toBeNull();
    expect(screen.queryByText(/none yet/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /view all/i })).toBeNull();
  });

  it('keeps a very long name on one line and still names it in full for a pointer and a screen reader', () => {
    const long = 'A'.repeat(80);
    renderBoard({ skills: [skill('long', { name: long })] });
    const name = within(rows()[0]).getByText(long);
    expect(name).toHaveAttribute('title', long);
    expect(name).toHaveClass('web-board-skill-name');
  });

  it('opens the Skills view when View all is pressed', async () => {
    const onViewSkills = renderBoard({ skills: [skill('a', { xp: 1 })] });
    await userEvent.setup().click(screen.getByRole('button', { name: 'View all 1' }));
    expect(onViewSkills).toHaveBeenCalledTimes(1);
  });
});
