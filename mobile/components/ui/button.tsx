import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppText } from '@/components/ui/app-text';
import { MOTION } from '@eiyu/shared';

import { fonts } from '@/constants/eiyu-theme';
import { useTokens } from '@/contexts/theme-store';
import { useReducedMotion } from './use-reduced-motion';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'destructive';

interface Props {
  variant: ButtonVariant;
  label: string;
  onPress: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  disabled?: boolean;
  busy?: boolean;
  icon?: ReactNode;
  /** A tighter button for a dense bar (13sp label, 12dp side padding, still 48dp tall). Its label stops scaling at 1.3x. */
  compact?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

function colours(t: Readonly<Record<string, string>>, variant: ButtonVariant) {
  switch (variant) {
    case 'primary': return { background: t.accent, border: t.accent, text: t['on-accent'] };
    case 'secondary': return { background: 'transparent', border: t['accent-border'], text: t['accent-text'] };
    case 'quiet': return { background: 'transparent', border: 'transparent', text: t['muted-flat'] };
    case 'destructive': return { background: t['danger-glass'], border: t['danger-border'], text: t.danger };
  }
}

/** The HUD button: Rajdhani caps, 4px corners, 48dp tall. A busy button keeps its label and ignores further presses. */
export function Button({ variant, label, onPress, onPressIn, onPressOut, disabled, busy, icon, compact, accessibilityLabel, testID, style }: Props) {
  const t = useTokens();
  const reduced = useReducedMotion();
  const c = colours(t, variant);
  const inactive = !!disabled || !!busy;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={({ pressed }) => [
        styles.base,
        compact && styles.baseCompact,
        { backgroundColor: c.background, borderColor: c.border },
        inactive && styles.inactive,
        pressed && !reduced && { transform: [{ scale: MOTION.pressScale }] },
        style,
      ]}>
      {busy ? <ActivityIndicator size="small" color={c.text} accessibilityElementsHidden /> : icon ? <View>{icon}</View> : null}
      <AppText
        maxFontSizeMultiplier={compact ? 1.3 : undefined}
        style={[styles.label, compact && styles.labelCompact, { color: c.text, fontFamily: fonts.display }]}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  baseCompact: { paddingHorizontal: 12 },
  inactive: { opacity: 0.5 },
  label: { fontSize: 14, letterSpacing: 1.1, textTransform: 'uppercase', textAlign: 'center', flexShrink: 1 },
  labelCompact: { fontSize: 13, letterSpacing: 0.8 },
});
