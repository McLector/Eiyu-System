import { screen } from '@testing-library/react-native';
import type { Quest } from '@eiyu/shared';
import { StyleSheet } from 'react-native';

import { renderWithTheme } from '../../ui/test-theme';
import { QuestRow } from '../quest-row';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const counter = {
  id: 'q', name: 'Drink water', stat: 'STR', difficulty: 'Easy', easyVersion: 'One glass', description: null, questType: 'habit',
  archived: false, time: '08:00', days: [1, 3, 5], streak: 0, frozen: false, completed: false, targetCount: 8, progressCount: 3,
} as Quest;

const row = (quest: Quest) => renderWithTheme(
  <QuestRow quest={quest} pending={false} onToggle={jest.fn()} onOpen={jest.fn()} onAdjustProgress={jest.fn()} onActions={jest.fn()} />,
);

describe('QuestRow sizes', () => {
  it('keeps the quest name at 15sp and lets it scale with the system font', async () => {
    await row(counter);
    expect(screen.getByText('Drink water')).toHaveStyle({ fontSize: 15 });
    expect(screen.getByText('Drink water')).not.toHaveProp('maxFontSizeMultiplier');
  });

  it('trims the counter stepper to give the name room, and keeps every button 48dp tall', async () => {
    await row(counter);
    const down = StyleSheet.flatten(screen.getByRole('button', { name: 'Decrease progress for Drink water' }).props.style);
    const up = StyleSheet.flatten(screen.getByRole('button', { name: 'Increase progress for Drink water' }).props.style);
    expect(down.minWidth).toBe(36);
    expect(up.minWidth).toBe(36);
    expect(down.minHeight).toBe(48);
    expect(up.minHeight).toBe(48);
    expect(screen.getByText('3/8')).toHaveStyle({ minWidth: 32 });
  });

  it('does not touch the plain checkbox hit area', async () => {
    await row({ ...counter, targetCount: null, progressCount: 0 } as Quest);
    const hit = StyleSheet.flatten(screen.getByTestId('quest-checkbox').props.style);
    expect(hit.minWidth).toBe(48);
    expect(hit.minHeight).toBe(48);
  });
});
