import { screen, userEvent } from '@testing-library/react-native';
import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import AccountHeader from '../eiyu/account-header';
import { renderWithTheme } from '../ui/test-theme';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn(), setParams: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('@/contexts/auth-store', () => ({ useAuth: () => ({ signOut: jest.fn(), session: { user: { id: 'owner-a' } } }) }));
jest.mock('@eiyu/shared', () => ({ ...jest.requireActual('@eiyu/shared'),
  fetchProcessingAccess: jest.fn().mockResolvedValue({ userId: 'owner-a', aiConsent: false }),
  setProcessingConsent: jest.fn(),
}));

let mockUser = { name: 'Yuki Tanaka', userClass: 'Ranger', rank: 'C', quests: [] as unknown[] };
jest.mock('@/contexts/eiyu-store', () => ({
  useEiyu: () => ({
    user: mockUser,
    saveProfile: jest.fn(),
    restoreQuest: jest.fn(),
    deleteQuest: jest.fn(),
    notificationsEnabled: true,
    setNotificationsEnabled: jest.fn(),
  }),
}));

const style = (element: unknown) => (StyleSheet.flatten(element as StyleProp<TextStyle & ViewStyle>) ?? {}) as TextStyle & ViewStyle;

describe('account header: name and title sit next to the rank', () => {
  beforeEach(() => { mockUser = { name: 'Yuki Tanaka', userClass: 'Ranger', rank: 'C', quests: [] }; });

  it('does not stretch the name block, so the rank stays beside it instead of at the far edge', async () => {
    await renderWithTheme(<AccountHeader />);
    const copy = style(screen.getByTestId('account-copy').props.style);
    expect(copy.flex).toBeUndefined();
    expect(copy.flexGrow ?? 0).toBe(0);
    expect(copy.flexShrink).toBe(1);
    expect(copy.minWidth).toBe(0);
  });

  it('keeps the rank box from shrinking and the account button shrinkable', async () => {
    await renderWithTheme(<AccountHeader />);
    expect(style(screen.getByTestId('account-rank').props.style).flexShrink).toBe(0);
    expect(style(screen.getByTestId('account-trigger').props.style).flexShrink).toBe(1);
  });

  it('reads at 14sp for the name and 12sp for the title (the title was 10sp)', async () => {
    await renderWithTheme(<AccountHeader />);
    expect(style(screen.getByTestId('account-name').props.style).fontSize).toBe(14);
    expect(style(screen.getByTestId('account-title').props.style).fontSize).toBe(12);
  });

  it('caps header text growth at 1.3 so a large system font cannot push the rank off screen', async () => {
    await renderWithTheme(<AccountHeader />);
    expect(screen.getByTestId('account-name')).toHaveProp('maxFontSizeMultiplier', 1.3);
    expect(screen.getByTestId('account-title')).toHaveProp('maxFontSizeMultiplier', 1.3);
  });

  it('keeps a very long name and title on one line each', async () => {
    mockUser = { ...mockUser, name: 'A'.repeat(80), userClass: 'B'.repeat(80) };
    await renderWithTheme(<AccountHeader />);
    expect(screen.getByTestId('account-name')).toHaveProp('numberOfLines', 1);
    expect(screen.getByTestId('account-title')).toHaveProp('numberOfLines', 1);
  });
});

describe('account header: perceived title wording', () => {
  beforeEach(() => { mockUser = { name: 'Yuki Tanaka', userClass: 'Ranger', rank: 'C', quests: [] }; });

  it('speaks name, title and rank', async () => {
    await renderWithTheme(<AccountHeader />);
    expect(screen.getByRole('button', { name: 'Yuki Tanaka, Ranger, rank C' })).toBeOnTheScreen();
  });

  it('leaves out an empty title in the spoken name', async () => {
    mockUser = { ...mockUser, userClass: '' };
    await renderWithTheme(<AccountHeader />);
    expect(screen.getByRole('button', { name: 'Yuki Tanaka, rank C' })).toBeOnTheScreen();
  });

  it('names the profile field Perceived title and no longer calls it Class', async () => {
    const user = userEvent.setup();
    await renderWithTheme(<AccountHeader />);
    await user.press(screen.getByTestId('account-trigger'));
    await user.press(screen.getByRole('menuitem', { name: 'Edit details' }));
    expect(await screen.findByLabelText('Perceived title')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Class')).toBeNull();
    expect(screen.queryByText(/name and class/i)).toBeNull();
  });
});
