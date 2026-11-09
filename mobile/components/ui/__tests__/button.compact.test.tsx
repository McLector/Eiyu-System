import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Button } from '../button';
import { renderWithTheme } from '../test-theme';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Button compact', () => {
  it('uses a 13sp label with 0.8 tracking and a 48dp touch height', async () => {
    await renderWithTheme(<Button variant="primary" compact label="Add" onPress={() => {}} />);
    expect(screen.getByText('Add')).toHaveStyle({ fontSize: 13, letterSpacing: 0.8 });
    const style = StyleSheet.flatten(screen.getByRole('button', { name: 'Add' }).props.style);
    expect(style.minHeight).toBe(48);
    expect(style.paddingHorizontal).toBe(12);
  });

  it('caps its label growth at 1.3', async () => {
    await renderWithTheme(<Button variant="primary" compact label="Add" onPress={() => {}} />);
    expect(screen.getByText('Add')).toHaveProp('maxFontSizeMultiplier', 1.3);
  });

  it('leaves the normal button at 14sp, uncapped, for every other screen', async () => {
    await renderWithTheme(<Button variant="primary" label="Save" onPress={() => {}} />);
    expect(screen.getByText('Save')).toHaveStyle({ fontSize: 14, letterSpacing: 1.1 });
    expect(screen.getByText('Save')).not.toHaveProp('maxFontSizeMultiplier');
  });
});
