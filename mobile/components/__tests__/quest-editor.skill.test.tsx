import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Skill } from '@eiyu/shared';

import { habitQuest, makeEditorStore } from '../../test-support/quest-editor-kit';
import { renderWithTheme } from '../ui/test-theme';

// The "Track as skill" row on the quest form: daily quests only, and it never speaks about a skill it cannot see.

let mockParams: { id?: string; type?: string } = {};
let mockStore: ReturnType<typeof makeEditorStore>;

jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ addListener: () => () => {}, dispatch: jest.fn() }),
}));
jest.mock('@/contexts/eiyu-store', () => ({ useEiyu: () => mockStore }));
jest.mock('@/lib/haptics', () => ({ hapticLight: jest.fn(), hapticSuccess: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }) }));
jest.mock('react-native-keyboard-controller', () => {
  const React = require('react');
  const { View } = require('react-native');
  const passthrough = ({ children, ...props }: any) => React.createElement(View, props, children);
  return { KeyboardAwareScrollView: passthrough, KeyboardAvoidingView: passthrough };
});

const { default: QuestEditorScreen } = require('../../app/quest-editor') as typeof import('../../app/quest-editor');

const skill = (over: Partial<Skill> = {}): Skill => ({ id: 's1', habitId: 'habit-1', name: 'Walking', tracking: true, xp: 40, ...over });

const row = () => screen.queryByRole('switch', { name: 'Track as skill' });
const nameField = () => screen.queryByLabelText('Skill name');
const saved = () => mockStore.saveHabit.mock.calls[0][0].values as Record<string, unknown>;

async function fillNewDaily(name = 'Read every day') {
  await fireEvent.changeText(screen.getByLabelText('Quest name'), name);
  await fireEvent.changeText(screen.getByPlaceholderText('e.g. Code for 20 minutes'), 'Read one page');
}
async function save() {
  await fireEvent.press(screen.getByTestId('quest-save'));
  await waitFor(() => expect(mockStore.saveHabit).toHaveBeenCalled());
}
async function openNew(type: string = 'habit', skillState = {}) {
  mockParams = { type };
  mockStore = makeEditorStore([], undefined, [], skillState);
  await renderWithTheme(<QuestEditorScreen />);
}
async function openEdit(skillState = {}) {
  mockParams = { id: habitQuest.id };
  mockStore = makeEditorStore([habitQuest], undefined, [], skillState);
  await renderWithTheme(<QuestEditorScreen />);
}

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
  mockParams = {};
});

describe('the Track as skill row', () => {
  it('is on a daily quest, off by default, with the help line and no name field yet', async () => {
    await openNew();
    expect(row()?.props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText(/earns xp on every completion, same as the attribute/i)).toBeOnTheScreen();
    expect(nameField()).toBeNull();
  });

  it.each(['one_time', 'backlog'])('is not offered on a %s quest', async type => {
    await openNew(type);
    expect(row()).toBeNull();
    expect(nameField()).toBeNull();
  });

  it('shows the name field only while the switch is on, with the quest name as its placeholder', async () => {
    await openNew();
    await fireEvent.changeText(screen.getByLabelText('Quest name'), 'Read every day');
    await fireEvent.press(row()!);
    expect(row()?.props.accessibilityState).toMatchObject({ checked: true });
    expect(nameField()?.props.placeholder).toBe('Read every day');
    await fireEvent.press(row()!);
    expect(nameField()).toBeNull();
  });
});

describe('saving a new daily quest', () => {
  it('sends nothing about skills while the switch is off', async () => {
    await openNew();
    await fillNewDaily();
    await save();
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the choice and no name when the name is left blank (the server uses the quest name)', async () => {
    await openNew();
    await fillNewDaily();
    await fireEvent.press(row()!);
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: true });
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the typed skill name, trimmed', async () => {
    await openNew();
    await fillNewDaily();
    await fireEvent.press(row()!);
    await fireEvent.changeText(nameField()!, '  Reading  ');
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: true, skillName: 'Reading' });
  });

  it('sends nothing about skills once the type is changed to 1-Time, even if the switch was on', async () => {
    await openNew();
    await fireEvent.press(row()!);
    await fireEvent.press(screen.getByRole('radio', { name: '1-Time' }));
    expect(row()).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Quest name'), 'Call the bank');
    await save();
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('does not wait for the skills read: a brand new quest has nothing to be wrong about', async () => {
    await openNew('habit', { skillsReady: false });
    expect(row()?.props.accessibilityState).toMatchObject({ disabled: false });
  });
});

describe('a skill name that is too long', () => {
  it('shows the message beside the field and blocks the save, then allows it again once shortened', async () => {
    await openNew();
    await fillNewDaily();
    await fireEvent.press(row()!);
    await fireEvent.changeText(nameField()!, 'x'.repeat(81));
    expect(screen.getByText('Skill name must be 80 characters or fewer.')).toBeOnTheScreen();
    expect(screen.getByTestId('quest-save').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(nameField()!, 'x'.repeat(80));
    expect(screen.queryByText(/80 characters or fewer/)).toBeNull();
    expect(screen.getByTestId('quest-save').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('does not block the save while the switch is off, whatever was typed before', async () => {
    await openNew();
    await fillNewDaily();
    await fireEvent.press(row()!);
    await fireEvent.changeText(nameField()!, 'x'.repeat(200));
    await fireEvent.press(row()!);
    expect(screen.getByTestId('quest-save').props.accessibilityState).toMatchObject({ disabled: false });
  });
});

describe('editing a quest that already has a skill', () => {
  it('shows it on, with its own name, and sends nothing when nothing about the skill changed', async () => {
    await openEdit({ skills: [skill({ name: 'Keys' })] });
    expect(row()?.props.accessibilityState).toMatchObject({ checked: true });
    expect(nameField()?.props.value).toBe('Keys');
    expect(screen.getByText(/switch off to pause: it keeps its level/i)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Code for 20 minutes'), 'Walk to the door');
    await save();
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('sends the new name when it is renamed', async () => {
    await openEdit({ skills: [skill()] });
    await fireEvent.changeText(nameField()!, 'Strolling');
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: true, skillName: 'Strolling' });
  });

  it('pauses it when switched off', async () => {
    await openEdit({ skills: [skill()] });
    await fireEvent.press(row()!);
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: false });
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('shows a paused skill as off and resumes it when switched on', async () => {
    await openEdit({ skills: [skill({ tracking: false })] });
    expect(row()?.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(row()!);
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: true });
  });

  it('turns one on for a quest that never had a skill', async () => {
    await openEdit({ skills: [] });
    expect(row()?.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(row()!);
    await save();
    expect(saved()).toMatchObject({ trackAsSkill: true });
  });

  it('another quest\'s skill is not shown on this quest', async () => {
    await openEdit({ skills: [skill({ habitId: 'other', name: 'Not mine' })] });
    expect(row()?.props.accessibilityState).toMatchObject({ checked: false });
  });
});

describe('editing before the skills are known', () => {
  it('disables the switch with a loading hint, and a save sends nothing about skills (it can never pause a real skill)', async () => {
    await openEdit({ skills: [], skillsReady: false });
    expect(row()?.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('Skills are still loading.')).toBeOnTheScreen();
    await save();
    expect(saved()).not.toHaveProperty('trackAsSkill');
    expect(saved()).not.toHaveProperty('skillName');
  });

  it('after a failed read, says so and offers a retry that reads again', async () => {
    await openEdit({ skills: [], skillsReady: false, skillsError: 'Network request failed' });
    expect(row()?.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByText('Skills are still loading.')).toBeNull();
    expect(screen.getByText(/could not load skills/i)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /retry/i }));
    expect(mockStore.retrySkills).toHaveBeenCalled();
  });
});
