import { screen, userEvent } from '@testing-library/react-native';
import { initialUser, type Skill, type UserProfile } from '@eiyu/shared';

import { renderWithTheme, TestThemeProvider } from '../ui/test-theme';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The fourth Status view: Skills. It opens from the Board's View all through a `view=skills` route param, and a tab
// screen stays mounted, so the param has to be read again every time it arrives.

let mockParams: { view?: string } = {};
const mockSetParams = jest.fn();
jest.mock('expo-router', () => ({
  router: { setParams: (...args: unknown[]) => mockSetParams(...args) },
  useLocalSearchParams: () => mockParams,
}));

let mockStoreValue: { user: UserProfile; skills: Skill[]; skillsReady: boolean; skillsError: string | null; retrySkills: jest.Mock };
jest.mock('@/contexts/eiyu-store', () => ({ useEiyu: () => mockStoreValue }));
jest.mock('@/contexts/auth-store', () => ({ useAuth: () => ({ session: { user: { id: 'user-1' } } }) }));
// The other views have their own tests; stubs keep this one about the view switch.
jest.mock('@/components/status/habit-heatmap', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/status/hero-panel', () => ({ HeroPanel: () => null }));
jest.mock('@/components/status/weekly-panel', () => ({ WeeklyPanel: () => null }));
jest.mock('@/components/status/weekly-debrief', () => ({ WeeklyDebrief: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import StatusScreen from '../../app/(tabs)/status';

const skill = (id: string, over: Partial<Skill> = {}): Skill => ({ id, habitId: `h-${id}`, name: `Skill ${id}`, tracking: true, xp: 0, ...over });

function setStore(over: Partial<typeof mockStoreValue> = {}) {
  mockStoreValue = {
    user: { ...initialUser, name: 'Yuki Tanaka', userClass: 'Ranger', rank: 'C', timeZone: 'UTC', quests: [], longQuests: [] },
    skills: [], skillsReady: true, skillsError: null, retrySkills: jest.fn(), ...over,
  };
}
const radio = (name: string) => screen.getByRole('radio', { name });

beforeEach(() => { mockParams = {}; mockSetParams.mockClear(); setStore(); });

describe('Status Skills view', () => {
  it('is the fourth view, after Weekly', async () => {
    await renderWithTheme(<StatusScreen />);
    expect(screen.getAllByRole('radio').map(item => item.props.accessibilityLabel)).toEqual(['HERO', 'STATS', 'WEEKLY', 'SKILLS']);
  });

  it('opens on Stats and keeps the skills out of view until Skills is chosen', async () => {
    setStore({ skills: [skill('a')] });
    await renderWithTheme(<StatusScreen />);
    expect(radio('STATS')).toBeSelected();
    expect(screen.queryByText('Skill a')).toBeNull();
    await userEvent.setup().press(radio('SKILLS'));
    expect(radio('SKILLS')).toBeSelected();
    expect(screen.getByText('Skill a')).toBeOnTheScreen();
  });

  it('shows the empty state for an account with no skills', async () => {
    await renderWithTheme(<StatusScreen />);
    await userEvent.setup().press(radio('SKILLS'));
    expect(screen.getByText('No skills yet')).toBeOnTheScreen();
  });

  it('retries a failed skills read from the Skills view', async () => {
    const retrySkills = jest.fn();
    setStore({ skillsReady: false, skillsError: 'Network request failed', retrySkills });
    await renderWithTheme(<StatusScreen />);
    await userEvent.setup().press(radio('SKILLS'));
    await userEvent.setup().press(screen.getByRole('button', { name: /retry/i }));
    expect(retrySkills).toHaveBeenCalledTimes(1);
  });
});

describe('Status Skills view from the Board (view=skills)', () => {
  it('opens on Skills when it is asked for, and clears the param so it can be asked for again', async () => {
    setStore({ skills: [skill('a')] });
    mockParams = { view: 'skills' };
    await renderWithTheme(<StatusScreen />);
    expect(radio('SKILLS')).toBeSelected();
    expect(screen.getByText('Skill a')).toBeOnTheScreen();
    expect(mockSetParams).toHaveBeenCalledWith({ view: undefined });
  });

  it('moves to Skills when the request arrives while the screen is already open on another view', async () => {
    const view = await renderWithTheme(<StatusScreen />);
    expect(radio('STATS')).toBeSelected();
    mockParams = { view: 'skills' };
    await view.rerender(<TestThemeProvider><StatusScreen /></TestThemeProvider>);
    expect(radio('SKILLS')).toBeSelected();
  });

  it('ignores a view it does not know and leaves Stats showing', async () => {
    mockParams = { view: 'nonsense' };
    await renderWithTheme(<StatusScreen />);
    expect(radio('STATS')).toBeSelected();
  });

  it('does not push the person back to Skills after they choose another view', async () => {
    mockParams = { view: 'skills' };
    await renderWithTheme(<StatusScreen />);
    mockParams = {};
    await userEvent.setup().press(radio('STATS'));
    expect(radio('STATS')).toBeSelected();
  });
});
