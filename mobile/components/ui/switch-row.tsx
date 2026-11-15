import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { fonts } from '@/constants/eiyu-theme';
import { useTokens } from '@/contexts/theme-store';

function Toggle({ on }: { on: boolean }) {
  const t = useTokens();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.track, { backgroundColor: on ? t['accent-strong'] : t.track, borderColor: on ? t['accent-border'] : t['divider-flat'] }]}>
      <View style={[styles.thumb, { backgroundColor: on ? t.accent : t['dim-flat'], left: on ? 22 : 3 }]} />
    </View>
  );
}

/** A titled row with an on/off switch on the right. The whole row is the tap target, and its title is the screen-reader name. */
export function SwitchRow({ label, sub, value, onChange, disabled, testID, lead, trail }: {
  label: string;
  sub?: string;
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  testID?: string;
  lead?: ReactNode;
  trail?: ReactNode;
}) {
  const t = useTokens();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[styles.row, disabled && styles.disabled]}>
      <View style={styles.rowCopy}>
        <AppText style={[styles.rowLabel, { color: t.text, fontFamily: fonts.body }]}>{label}</AppText>
        {sub ? <AppText style={[styles.rowSub, { color: t['dim-flat'], fontFamily: fonts.body }]}>{sub}</AppText> : null}
      </View>
      <View style={styles.rowEnd}>
        {lead}
        <Toggle on={value} />
        {trail}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  disabled: { opacity: 0.5 },
  rowCopy: { flex: 1 },
  rowEnd: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowLabel: { fontSize: 15 },
  rowSub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  track: { width: 44, height: 24, borderRadius: 12, borderWidth: 1.5, justifyContent: 'center' },
  thumb: { position: 'absolute', width: 16, height: 16, borderRadius: 8, top: 2.5 },
});
