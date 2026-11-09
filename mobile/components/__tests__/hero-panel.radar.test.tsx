import { screen } from '@testing-library/react-native';
import { initialUser, type UserProfile } from '@eiyu/shared';

import { renderWithTheme } from '../ui/test-theme';
import { HeroPanel } from '../status/hero-panel';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockRadarProps = jest.fn();
jest.mock('@/components/eiyu/radar-chart', () => ({
  RadarChart: (props: unknown) => { mockRadarProps(props); return null; },
}));

const withLevels = (levels: number[]): Pick<UserProfile, 'name' | 'userClass' | 'rank' | 'stats'> => ({
  name: 'Yuki', userClass: 'Ranger', rank: 'C',
  stats: Object.fromEntries((['STR', 'INT', 'DEX', 'WIS', 'CHA'] as const).map((stat, i) =>
    [stat, { ...initialUser.stats[stat], level: levels[i] }])) as UserProfile['stats'],
});

describe('HeroPanel radar scale', () => {
  beforeEach(() => mockRadarProps.mockClear());

  it('uses the shared scale, so a new hero is not drawn against a fixed 50', async () => {
    await renderWithTheme(<HeroPanel user={withLevels([1, 1, 1, 1, 1])} />);
    expect(mockRadarProps.mock.calls[0][0].maxValue).toBe(10);
  });

  it('grows the scale with the data, and past 50', async () => {
    await renderWithTheme(<HeroPanel user={withLevels([3, 17, 2, 4, 9])} />);
    expect(mockRadarProps.mock.calls[0][0].maxValue).toBe(20);
    mockRadarProps.mockClear();
    await renderWithTheme(<HeroPanel user={withLevels([51, 1, 1, 1, 1])} />);
    expect(mockRadarProps.mock.calls[0][0].maxValue).toBe(60);
  });

  it('still reads the levels aloud', async () => {
    await renderWithTheme(<HeroPanel user={withLevels([1, 2, 3, 4, 5])} />);
    expect(screen.getByLabelText('Stat levels: STR 1, INT 2, DEX 3, WIS 4, CHA 5')).toBeOnTheScreen();
  });
});
