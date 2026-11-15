import { Pressable, StyleSheet, View } from 'react-native';
import { skillRow, skillsForList, skillSummary, type Skill } from '@eiyu/shared';

import { AppText } from '@/components/ui/app-text';
import { fonts } from '@/constants/eiyu-theme';
import { useTokens } from '@/contexts/theme-store';

interface Props {
  skills: Skill[];
  /** The skills read has succeeded. Until then nothing may claim "no skills". */
  ready: boolean;
  error: string | null;
  onRetry: () => void;
}

/** The Skills view in Status: every skill with its tier, level, bar and XP; paused ones are dimmed and tagged. */
export function SkillsList({ skills, ready, error, onRetry }: Props) {
  const t = useTokens();

  if (!ready) {
    return error ? (
      <View style={styles.errorRow}>
        <AppText accessibilityRole="alert" style={[styles.note, { color: t.danger, fontFamily: fonts.body }]}>Could not load skills.</AppText>
        <Pressable accessibilityRole="button" accessibilityLabel="Retry loading skills" onPress={onRetry} style={styles.retry}>
          <AppText style={[styles.note, { color: t['accent-text'], fontFamily: fonts.body, textDecorationLine: 'underline' }]}>Retry</AppText>
        </Pressable>
      </View>
    ) : (
      <AppText style={[styles.note, { color: t['dim-flat'], fontFamily: fonts.body }]}>Loading skills…</AppText>
    );
  }

  if (skills.length === 0) {
    return (
      <View style={styles.empty}>
        <AppText style={[styles.emptyTitle, { color: t['dim-flat'], fontFamily: fonts.display }]}>No skills yet</AppText>
        <AppText style={[styles.note, styles.emptyBody, { color: t['dim-flat'], fontFamily: fonts.body }]}>
          Switch on Track as skill when you edit a daily quest, and it will show up here.
        </AppText>
      </View>
    );
  }

  return (
    <View>
      <AppText style={[styles.summary, { color: t['dim-flat'], fontFamily: fonts.display }]}>{skillSummary(skills).line}</AppText>
      {skillsForList(skills).map(skill => {
        const row = skillRow(skill);
        return (
          <View
            key={row.id}
            testID={`status-skill-row-${row.id}`}
            accessible
            accessibilityLabel={`${row.name}, ${row.paused ? 'paused, ' : ''}level ${row.level}, ${row.tierLabel}, ${row.xpLabel} XP`}
            style={[styles.row, { borderBottomColor: t['divider-flat'] }, row.paused && styles.paused]}>
            <View style={styles.head}>
              <AppText numberOfLines={1} ellipsizeMode="tail" style={[styles.name, { color: t.text, fontFamily: fonts.body }]}>{row.name}</AppText>
              {row.paused ? (
                <AppText style={[styles.tag, { color: t['muted-flat'], borderColor: t['divider-flat'], fontFamily: fonts.display }]}>Paused</AppText>
              ) : null}
              <AppText style={[styles.level, { color: t['accent-text'], fontFamily: fonts.mono }]}>{`Lv.${row.level}`}</AppText>
            </View>
            <View style={styles.meta}>
              <AppText style={[styles.tier, { color: t['muted-flat'], fontFamily: fonts.body }]}>{row.tierLabel}</AppText>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={`${row.name} XP progress: ${Math.round(row.fraction * 100)}%`}
                accessibilityValue={{ min: 0, max: 100, now: Math.round(row.fraction * 100) }}
                style={[styles.track, { backgroundColor: t['bar-track'] }]}>
                <View style={[styles.fill, { backgroundColor: t.accent, width: `${Math.min(100, Math.max(0, row.fraction * 100))}%` }]} />
              </View>
              <AppText style={[styles.xp, { color: t['dim-flat'], fontFamily: fonts.mono }]}>{row.xpLabel}</AppText>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 12, lineHeight: 17 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  retry: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  empty: { paddingVertical: 24, alignItems: 'center', gap: 6 },
  emptyTitle: { fontSize: 16, letterSpacing: 1, textTransform: 'uppercase' },
  emptyBody: { textAlign: 'center' },
  summary: { fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 8 },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 6 },
  paused: { opacity: 0.6 },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  name: { flex: 1, minWidth: 0, fontSize: 14 },
  tag: { fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', borderWidth: 1, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 1 },
  level: { fontSize: 14 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tier: { fontSize: 12 },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: '100%' },
  xp: { fontSize: 11 },
});
