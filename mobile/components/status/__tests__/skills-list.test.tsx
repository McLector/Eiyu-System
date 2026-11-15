import { screen, userEvent } from '@testing-library/react-native';
import type { Skill } from '@eiyu/shared';

import { renderWithTheme } from '../../ui/test-theme';
import { SkillsList } from '../skills-list';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Skills view in Status: every skill with its tier, level, bar and XP; paused ones dimmed and tagged.

const skill = (id: string, over: Partial<Skill> = {}): Skill => ({ id, habitId: `h-${id}`, name: `Skill ${id}`, tracking: true, xp: 0, ...over });

async function list(props: { skills?: Skill[]; ready?: boolean; error?: string | null; onRetry?: () => void } = {}) {
  await renderWithTheme(<SkillsList skills={props.skills ?? []} ready={props.ready ?? true} error={props.error ?? null} onRetry={props.onRetry ?? jest.fn()} />);
}
const rows = () => screen.queryAllByTestId(/^status-skill-row-/);

describe('SkillsList', () => {
  it('says how many skills there are and how many are paused', async () => {
    await list({ skills: [skill('a'), skill('b'), skill('c'), skill('d'), skill('e', { tracking: false })] });
    expect(screen.getByText('5 skills · 1 paused')).toBeOnTheScreen();
  });

  it('says "1 skill" for a single skill, with no paused count when none is paused', async () => {
    await list({ skills: [skill('a')] });
    expect(screen.getByText('1 skill')).toBeOnTheScreen();
  });

  it('shows the tier and level in it, a bar and the XP for a skill that is part way through a level', async () => {
    await list({ skills: [skill('a', { name: 'Piano', xp: 1115 })] });
    expect(screen.getByText('Piano')).toBeOnTheScreen();
    expect(screen.getByText('Lv.7')).toBeOnTheScreen();
    expect(screen.getByText('Novice 7')).toBeOnTheScreen();
    expect(screen.getByText('140/250')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'Piano XP progress: 56%' })).toBeOnTheScreen();
  });

  it('shows a new skill as Novice 1 with an empty bar', async () => {
    await list({ skills: [skill('a', { name: 'New', xp: 0 })] });
    expect(screen.getByText('Lv.1')).toBeOnTheScreen();
    expect(screen.getByText('Novice 1')).toBeOnTheScreen();
    expect(screen.getByText('0/100')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'New XP progress: 0%' })).toBeOnTheScreen();
  });

  it('at the top, stops at level 60 with a full bar and keeps counting the XP', async () => {
    await list({ skills: [skill('a', { name: 'Master', xp: 5_000_000 })] });
    expect(screen.getByText('Lv.60')).toBeOnTheScreen();
    expect(screen.getByText('Transcendent 10')).toBeOnTheScreen();
    expect(screen.getByText('MAX · 5,000,000')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'Master XP progress: 100%' })).toBeOnTheScreen();
  });

  it('lists tracked skills by XP first and paused skills after them, with a Paused tag', async () => {
    await list({ skills: [skill('p', { name: 'Paused one', xp: 900, tracking: false }), skill('a', { name: 'Low', xp: 10 }), skill('b', { name: 'High', xp: 500 })] });
    expect(rows().map(row => row.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^High, /), expect.stringMatching(/^Low, /), expect.stringMatching(/^Paused one, paused, /),
    ]);
    expect(screen.getAllByText('Paused')).toHaveLength(1);
  });

  it('reads each row as one sentence for a screen reader', async () => {
    await list({ skills: [skill('a', { name: 'Piano', xp: 1115 }), skill('p', { name: 'Chess', xp: 0, tracking: false })] });
    expect(rows().map(row => row.props.accessibilityLabel)).toEqual([
      'Piano, level 7, Novice 7, 140/250 XP',
      'Chess, paused, level 1, Novice 1, 0/100 XP',
    ]);
  });

  it('dims a paused row', async () => {
    await list({ skills: [skill('a'), skill('p', { tracking: false })] });
    const [active, paused] = rows();
    expect(active).not.toHaveStyle({ opacity: 0.6 });
    expect(paused).toHaveStyle({ opacity: 0.6 });
  });

  it('keeps a very long name to one line and lets the level keep its place', async () => {
    const long = 'B'.repeat(80);
    await list({ skills: [skill('a', { name: long })] });
    const name = screen.getByText(long);
    expect(name).toHaveProp('numberOfLines', 1);
    expect(name).toHaveProp('ellipsizeMode', 'tail');
    expect(screen.getByText('Lv.1')).toBeOnTheScreen();
  });

  it('with no skills, explains how to get one and has no summary line or rows', async () => {
    await list({ skills: [] });
    expect(screen.getAllByText('No skills yet')).toHaveLength(1);
    expect(screen.getByText(/switch on track as skill when you edit a daily quest/i)).toBeOnTheScreen();
    expect(rows()).toHaveLength(0);
  });

  it('while the skills are loading, says so and does not claim there are none', async () => {
    await list({ skills: [], ready: false });
    expect(screen.getByText('Loading skills…')).toBeOnTheScreen();
    expect(screen.queryByText('No skills yet')).toBeNull();
  });

  it('after a failed read, shows the error with a retry and does not claim there are none', async () => {
    const onRetry = jest.fn();
    await list({ skills: [], ready: false, error: 'Network request failed', onRetry });
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load skills/i);
    expect(screen.queryByText('No skills yet')).toBeNull();
    await userEvent.setup().press(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps showing skills it already has when a later refresh fails', async () => {
    await list({ skills: [skill('a')], ready: true, error: 'Network request failed' });
    expect(screen.getByText('Skill a')).toBeOnTheScreen();
  });
});
