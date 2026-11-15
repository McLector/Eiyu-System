import { screen, userEvent } from '@testing-library/react-native';
import { initialUser, type Skill } from '@eiyu/shared';

import { renderWithTheme } from '../../ui/test-theme';
import { ProfileStrip } from '../profile-strip';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The skills block under the attributes: name and level only, the top three tracked skills, then View all.
// Like the attributes, it shows only after the strip is opened.

const skill = (id: string, over: Partial<Skill> = {}): Skill => ({ id, habitId: `h-${id}`, name: `Skill ${id}`, tracking: true, xp: 0, ...over });

async function strip(props: { skills?: Skill[]; skillsReady?: boolean; onViewSkills?: () => void } = {}, open = true) {
  await renderWithTheme(
    <ProfileStrip name="Yuki Tanaka" userClass="Ranger" rank="C" stats={initialUser.stats} completed={3} total={7}
      skills={props.skills ?? []} skillsReady={props.skillsReady ?? true} onViewSkills={props.onViewSkills ?? jest.fn()} />,
  );
  if (open) await userEvent.setup().press(screen.getByRole('button', { name: /Yuki Tanaka/ }));
}
const rowNames = () => screen.queryAllByTestId(/^board-skill-row-/).map(row => row.props.accessibilityLabel as string);

describe('ProfileStrip skills block', () => {
  it('is not shown until the strip is opened', async () => {
    await strip({ skills: [skill('a', { xp: 10 })] }, false);
    expect(screen.queryByText('SKILLS')).toBeNull();
    expect(screen.queryByTestId('board-skill-row-a')).toBeNull();
  });

  it('shows the three tracked skills with the most XP, highest first, with name and level only', async () => {
    await strip({ skills: [skill('a', { xp: 10 }), skill('b', { xp: 500 }), skill('c', { xp: 30 }), skill('d', { xp: 100 })] });
    expect(screen.getByText('SKILLS')).toBeOnTheScreen();
    expect(rowNames()).toEqual([expect.stringMatching(/^Skill b, level \d+$/), expect.stringMatching(/^Skill d, level \d+$/), expect.stringMatching(/^Skill c, level \d+$/)]);
    expect(screen.getAllByRole('progressbar', { name: /XP progress/ })).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'View all 4 skills' })).toBeOnTheScreen();
  });

  it('shows level 1 for a fresh skill and caps the level at 60 however much XP it has', async () => {
    await strip({ skills: [skill('new', { xp: 0 }), skill('max', { xp: 5_000_000 })] });
    expect(rowNames()).toEqual(['Skill max, level 60', 'Skill new, level 1']);
    expect(screen.getByText('Lv.60')).toBeOnTheScreen();
    expect(screen.getByText('Lv.1')).toBeOnTheScreen();
  });

  it('leaves a paused skill out of the rows but counts it in View all', async () => {
    await strip({ skills: [skill('a', { xp: 10 }), skill('p', { xp: 999, tracking: false }), skill('c', { xp: 5 })] });
    expect(rowNames().map(label => label.replace(/, level \d+$/, ''))).toEqual(['Skill a', 'Skill c']);
    expect(screen.getByRole('button', { name: 'View all 3 skills' })).toBeOnTheScreen();
  });

  it('says "View all 1 skill" for a single skill', async () => {
    await strip({ skills: [skill('a')] });
    expect(screen.getByRole('button', { name: 'View all 1 skill' })).toBeOnTheScreen();
  });

  it('with skills that are all paused, keeps the block, shows no rows, and still offers View all', async () => {
    await strip({ skills: [skill('p', { tracking: false }), skill('q', { tracking: false })] });
    expect(screen.getByText('SKILLS')).toBeOnTheScreen();
    expect(rowNames()).toEqual([]);
    expect(screen.queryByText(/none yet/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'View all 2 skills' })).toBeOnTheScreen();
  });

  it('with no skills, shows one muted invite line and no View all', async () => {
    await strip({ skills: [] });
    expect(screen.getByText('None yet. Switch on Track as skill when you edit a daily quest.')).toBeOnTheScreen();
    expect(rowNames()).toEqual([]);
    expect(screen.queryByRole('button', { name: /view all/i })).toBeNull();
  });

  it('shows nothing about skills until they have loaded, so an account that has some never sees the invite line', async () => {
    await strip({ skills: [], skillsReady: false });
    expect(screen.queryByText('SKILLS')).toBeNull();
    expect(screen.queryByText(/none yet/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /view all/i })).toBeNull();
  });

  it('keeps a very long name to one line and lets the level keep its place', async () => {
    const long = 'A'.repeat(80);
    await strip({ skills: [skill('long', { name: long })] });
    const name = screen.getByText(long);
    expect(name).toHaveProp('numberOfLines', 1);
    expect(name).toHaveProp('ellipsizeMode', 'tail');
    expect(screen.getByText('Lv.1')).toBeOnTheScreen();
  });

  it('caps the skill text at 1.3 like the rest of the strip', async () => {
    await strip({ skills: [skill('a')] });
    expect(screen.getByText('Skill a')).toHaveProp('maxFontSizeMultiplier', 1.3);
    expect(screen.getByText('Lv.1')).toHaveProp('maxFontSizeMultiplier', 1.3);
  });

  it('opens the Skills view from View all without folding the strip', async () => {
    const onViewSkills = jest.fn();
    await strip({ skills: [skill('a')], onViewSkills });
    await userEvent.setup().press(screen.getByRole('button', { name: 'View all 1 skill' }));
    expect(onViewSkills).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Yuki Tanaka/ })).toBeExpanded();
  });
});
