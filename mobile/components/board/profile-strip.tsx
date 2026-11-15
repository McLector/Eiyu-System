import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from '@/components/ui/app-text';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { boardSkills, profileInitials, RANK_CONFIG, skillRow, SKILL_BOARD_LIMIT, STATS, STAT_COLORS, type Rank, type Skill, type UserProfile } from '@eiyu/shared';

import { StatIcon } from '@/components/eiyu/icons';
import { SignaturePanel } from '@/components/ui/signature-panel';
import { useReducedMotion } from '@/components/ui/use-reduced-motion';
import { fonts } from '@/constants/eiyu-theme';
import { useTokens } from '@/contexts/theme-store';

/** How far this strip's text may grow with the system font size; the quest rows below it keep scaling freely. */
const CHROME_FONT_CAP = 1.3;

interface Props {
  name: string;
  userClass: string;
  rank: Rank;
  stats: UserProfile['stats'];
  /** Quests answered today and how many are due (the Board's Today count). */
  completed: number;
  total: number;
  /** The account's skills. Left out (or not ready) shows no skills block at all, so a slow read never looks like "none yet". */
  skills?: Skill[];
  skillsReady?: boolean;
  onViewSkills?: () => void;
}

/**
 * The per-stat XP bar. It animates scaleX rather than width so the fill glides on the UI thread while JS is busy
 * committing the completion that earned the XP; with "remove animations" on it jumps.
 */
function StatXpBar({ pct, color, track, stat, level }: { pct: number; color: string; track: string; stat: string; level: number }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(pct / 100);

  useEffect(() => {
    progress.value = reduced ? pct / 100 : withTiming(pct / 100, { duration: 550, easing: Easing.out(Easing.cubic) });
  }, [pct, progress, reduced]);

  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{ now: pct, min: 0, max: 100 }}
      accessibilityLabel={`${stat} XP progress: ${pct}% to level ${level + 1}`}
      style={[styles.xpTrack, { backgroundColor: track }]}>
      <Animated.View style={[styles.xpFill, { backgroundColor: color }, fillStyle]} />
    </View>
  );
}

/** A compact profile for the top of the Board: who you are, your rank and today's progress; tap for the five stats. */
export function ProfileStrip({ name, userClass, rank, stats, completed, total, skills = [], skillsReady = false, onViewSkills }: Props) {
  const t = useTokens();
  const [open, setOpen] = useState(false);
  const rankConfig = RANK_CONFIG[rank];
  const fraction = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const onBoard = boardSkills(skills, SKILL_BOARD_LIMIT);

  return (
    <SignaturePanel style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, rank ${rank}, ${completed} of ${total} due today`}
        accessibilityHint={open ? 'Hide stats' : 'Show stats'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(previous => !previous)}
        style={styles.trigger}>
        <View style={styles.top}>
          <View testID="board-profile-avatar" style={[styles.avatar, { backgroundColor: t['accent-glass'], borderColor: t['accent-border'] }]}>
            <AppText maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.avatarText, { color: t['accent-text'], fontFamily: fonts.display }]}>{profileInitials(name)}</AppText>
          </View>
          <View style={styles.copy}>
            <AppText testID="board-profile-name" numberOfLines={2} ellipsizeMode="tail" maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.name, { color: t.text, fontFamily: fonts.display }]}>{name}</AppText>
            <AppText testID="board-profile-title" numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.userClass, { color: t['muted-flat'], fontFamily: fonts.body }]}>{userClass}</AppText>
          </View>
          <AppText testID="board-profile-rank" maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.rank, { color: rankConfig.color, borderColor: rankConfig.color, fontFamily: fonts.display }]}>{rank}</AppText>
        </View>
        <View style={styles.today}>
          {/* The count is its own text so a flow (or a screen reader) can find "3/7" on its own. */}
          <AppText style={[styles.todayText, { color: t['dim-flat'], fontFamily: fonts.display }]}>TODAY</AppText>
          <AppText style={[styles.todayText, { color: t['accent-text'], fontFamily: fonts.mono }]}>{`${completed}/${total}`}</AppText>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Quests completed today"
            accessibilityValue={{ min: 0, max: total, now: completed }}
            style={[styles.todayTrack, { backgroundColor: t['bar-track'] }]}>
            <View testID="today-fill" style={[styles.todayFill, { backgroundColor: t.accent, width: `${fraction * 100}%` }]} />
          </View>
        </View>
      </Pressable>

      {open ? (
        <View style={[styles.stats, { borderTopColor: t['divider-flat'] }]}>
          {STATS.map(stat => {
            const data = stats[stat];
            const pct = data.xpMax > 0 ? Math.min(100, Math.max(0, Math.round((data.xp / data.xpMax) * 100))) : 0;
            return (
              <View key={stat} style={styles.statRow}>
                <StatIcon stat={stat} size={15} />
                <AppText style={[styles.statCode, { color: t['muted-flat'], fontFamily: fonts.display }]}>{stat}</AppText>
                <AppText style={[styles.statLevel, { color: STAT_COLORS[stat], fontFamily: fonts.mono }]}>{String(data.level)}</AppText>
                <StatXpBar pct={pct} color={STAT_COLORS[stat]} track={t['bar-track']} stat={stat} level={data.level} />
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Under the attributes, and outside the trigger above so View all does not fold the strip. */}
      {open && skillsReady ? (
        <View testID="board-skills" style={[styles.skills, { borderTopColor: t['divider-flat'] }]}>
          <AppText maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.skillsEyebrow, { color: t['dim-flat'], fontFamily: fonts.display }]}>SKILLS</AppText>
          {skills.length === 0 ? (
            <AppText maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.skillsEmpty, { color: t['dim-flat'], fontFamily: fonts.body }]}>
              None yet. Switch on Track as skill when you edit a daily quest.
            </AppText>
          ) : (
            <>
              {onBoard.shown.map(skill => {
                const row = skillRow(skill);
                return (
                  <View key={skill.id} testID={`board-skill-row-${skill.id}`} accessible accessibilityLabel={`${row.name}, level ${row.level}`} style={styles.skillRow}>
                    <AppText numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.skillName, { color: t.text, fontFamily: fonts.body }]}>{row.name}</AppText>
                    <AppText maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.skillLevel, { color: t['accent-text'], fontFamily: fonts.mono }]}>{`Lv.${row.level}`}</AppText>
                  </View>
                );
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View all ${onBoard.total} ${onBoard.total === 1 ? 'skill' : 'skills'}`}
                onPress={() => onViewSkills?.()}
                style={styles.skillsAll}>
                <AppText maxFontSizeMultiplier={CHROME_FONT_CAP} style={[styles.skillsAllText, { color: t['accent-text'], fontFamily: fonts.display }]}>{`View all ${onBoard.total}`}</AppText>
              </Pressable>
            </>
          )}
        </View>
      ) : null}
    </SignaturePanel>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 10 },
  trigger: { gap: 8, minHeight: 48 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '700' },
  copy: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, letterSpacing: 0.4 },
  userClass: { fontSize: 12, marginTop: 1 },
  rank: { minWidth: 28, minHeight: 28, paddingHorizontal: 5, paddingVertical: 2, borderWidth: 1.5, borderRadius: 4, textAlign: 'center', textAlignVertical: 'center', fontSize: 14 },
  today: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  todayText: { fontSize: 12 },
  todayTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  todayFill: { height: '100%' },
  stats: { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 10 },
  statRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statCode: { width: 34, fontSize: 12, letterSpacing: 1 },
  statLevel: { width: 24, fontSize: 13, textAlign: 'right' },
  xpTrack: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  xpFill: { height: '100%', width: '100%', transformOrigin: 'left center' },
  skills: { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  skillsEyebrow: { fontSize: 11, letterSpacing: 1.2, marginBottom: 2 },
  skillsEmpty: { fontSize: 12, lineHeight: 17 },
  skillRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, minHeight: 24 },
  skillName: { flex: 1, minWidth: 0, fontSize: 13 },
  skillLevel: { fontSize: 13 },
  skillsAll: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  skillsAllText: { fontSize: 12, letterSpacing: 1 },
});
