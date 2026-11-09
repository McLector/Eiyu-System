import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Chip } from '../chip';
import { renderWithTheme } from '../test-theme';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Chip fill', () => {
  it('shares the row equally and may shrink below its label width, so seven fit a 360dp screen', async () => {
    await renderWithTheme(<Chip kind="checkbox" fill label="Sa" accessibilityLabel="Saturday" selected onPress={() => {}} />);
    const style = StyleSheet.flatten(screen.getByRole('checkbox', { name: 'Saturday' }).props.style);
    expect(style.flex).toBe(1);
    expect(style.minWidth).toBe(0);
    expect(style.minHeight).toBe(48);
    expect(style.paddingHorizontal).toBe(2);
  });

  it('leaves a normal chip at its natural width', async () => {
    await renderWithTheme(<Chip label="Easy" selected={false} onPress={() => {}} />);
    const style = StyleSheet.flatten(screen.getByRole('radio', { name: 'Easy' }).props.style);
    expect(style.flex).toBeUndefined();
    expect(style.minWidth).toBe(44);
  });
});
