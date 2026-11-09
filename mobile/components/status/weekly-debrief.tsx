import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { AppText } from '@/components/ui/app-text';
import {
  generateWeeklySummaryNow, fetchWeeklyReviewAllowance, formatError, isWeeklySummaryLimitError, subscribeMailboxChanges, MAILBOX_MESSAGE,
  weeklyAllowanceLine, WEEKLY_LIMIT_MESSAGE, WEEKLY_EMPTY_MESSAGE, type WeeklyReviewAllowance,
  fetchProcessingAccess, fetchSavedWeeklySummary, fetchMailboxStatus, subscribeProcessingAccessChanges, PROCESSING_ACCESS_MESSAGE, type ProcessingAccess,
} from '@eiyu/shared';
import { MailboxVerification } from './mailbox-verification';
import {DebriefConsent} from './debrief-consent';

import { SparkleIcon } from '@/components/eiyu/icons';
import { Button } from '@/components/ui/button';
import { SignaturePanel } from '@/components/ui/signature-panel';
import { fonts } from '@/constants/eiyu-theme';
import { useTokens } from '@/contexts/theme-store';

const SHORT_LIMIT = 160;

/**
 * The AI weekly debrief. Opening Status only reads: the saved review and this week's count are requested as soon as Status opens
 * (not when the Weekly view is chosen), which hides the reads behind the other views. A review is written only when the person
 * taps Generate, and the server counts it, so two a week hold across devices.
 */
export function WeeklyDebrief({ userId, timeZone }: { userId: string | undefined; timeZone: string }) {
  return <AccountWeeklyDebrief key={`${userId}:${timeZone}`} userId={userId} timeZone={timeZone} />;
}
function AccountWeeklyDebrief({ userId, timeZone }: { userId: string | undefined; timeZone: string }) {
  const t = useTokens();
  const [summary, setSummary] = useState<string | null>(null);
  // `summary === null` alone cannot tell "still reading" from "no review this week", so the read says when it is done.
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [allowance, setAllowance] = useState<WeeklyReviewAllowance | null>(null);
  const [allowanceError, setAllowanceError] = useState<string | null>(null);
  const [allowanceReading, setAllowanceReading] = useState(false);
  const [processing, setProcessing] = useState<ProcessingAccess | null>(null);
  const revision = useRef(0);
  const generatingNow = useRef(false);
  useEffect(() => {
    const invalidate = () => { revision.current++; };
    const refresh = () => { invalidate(); setSummary(null); setLoaded(false); setError(current => current?.includes(MAILBOX_MESSAGE) ? current : null); setGenerateError(null); setGenerating(false); generatingNow.current = false; setAttempt(n => n + 1); };
    const mailbox = subscribeMailboxChanges(refresh);
    const permissions = subscribeProcessingAccessChanges(refresh);
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { invalidate(); mailbox(); permissions(); foreground.remove(); };
  }, []);

  /** Reads this week's count. A failed read hides the old number rather than leaving one that may be stale. */
  const readAllowance = useCallback(async (forRevision: number) => {
    setAllowanceReading(true);
    try {
      const next = await fetchWeeklyReviewAllowance();
      if (revision.current !== forRevision) return;
      setAllowance(next);
      setAllowanceError(null);
    } catch (err) {
      if (revision.current !== forRevision) return;
      setAllowance(null);
      setAllowanceError(formatError(err));
    } finally {
      if (revision.current === forRevision) setAllowanceReading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const current = revision.current;
    setSummary(null);
    setLoaded(false);
    setError(current => current?.includes(MAILBOX_MESSAGE) ? current : null);
    const load = async () => {
      const access = await fetchProcessingAccess();
      if (cancelled || current !== revision.current) return null;
      if (access.userId !== userId) throw new Error(PROCESSING_ACCESS_MESSAGE);
      setProcessing(access);
      if (access.canGenerateDebrief) void readAllowance(current);
      // Opening only reads. A review is written when the person taps Generate, never on open.
      if (access.canGenerateDebrief || access.canReadDebrief) return {text: await fetchSavedWeeklySummary(userId, timeZone)};
      const mailbox = await fetchMailboxStatus();
      if (cancelled || current !== revision.current) return null;
      if (mailbox.userId !== userId) throw new Error(PROCESSING_ACCESS_MESSAGE);
      throw new Error(!mailbox.verified ? MAILBOX_MESSAGE : PROCESSING_ACCESS_MESSAGE);
    };
    load()
      .then(result => { if (!cancelled && result) { setError(null); setSummary(result.text); setLoaded(true); } })
      .catch(err => { if (!cancelled) setError(formatError(err)); });
    return () => { cancelled = true; };
  }, [userId, timeZone, attempt, readAllowance]);

  const canGenerate = !!processing?.canGenerateDebrief;
  const hasReview = summary !== null;
  const canTap = canGenerate && loaded && !generating && !allowanceReading && !!allowance && allowance.remaining > 0;

  const generate = async () => {
    if (!userId || generatingNow.current || !canTap) return;
    generatingNow.current = true;
    const current = revision.current;
    setGenerating(true);
    setGenerateError(null);
    try {
      const next = await generateWeeklySummaryNow(userId, timeZone);
      if (revision.current === current) setSummary(next);
    } catch (err) {
      if (revision.current === current) setGenerateError(isWeeklySummaryLimitError(err) ? WEEKLY_LIMIT_MESSAGE : formatError(err));
    } finally {
      if (revision.current === current) { generatingNow.current = false; setGenerating(false); }
      // Whatever happened, read the count again: a refused or failed try is given back by the server, so it may not have moved.
      void readAllowance(revision.current);
    }
  };

  // While the two boxes are not both on, the card is the one thing to act on. Saved history still shows under it.
  const showCard = !!processing && !(processing.ageConsent && processing.aiConsent);
  const cardOnly = showCard && !processing?.canReadDebrief;
  const long = summary !== null && summary.length > SHORT_LIMIT;
  const shown = summary === null ? '' : expanded || !long ? summary : `${summary.slice(0, SHORT_LIMIT).trimEnd()}…`;
  const mutedBody = [styles.body, { color: t['muted-flat'], fontFamily: fonts.body }];
  const noteStyle = [styles.note, { color: t['dim-flat'], fontFamily: fonts.body }];

  return (
    <SignaturePanel style={styles.panel}>
      <View style={styles.head}>
        <SparkleIcon size={15} color={t['accent-text']} />
        <AppText style={[styles.title, { color: t['accent-text'], fontFamily: fonts.display }]}>WEEKLY DEBRIEF</AppText>
        <Button
          variant="secondary"
          label={generating ? 'GENERATING…' : hasReview ? 'REGENERATE' : 'GENERATE REVIEW'}
          accessibilityLabel={hasReview ? 'Regenerate weekly review' : 'Generate weekly review'}
          disabled={!canTap}
          onPress={() => void generate()}
        />
      </View>
      {processing && userId ? <DebriefConsent userId={userId} access={processing} onChanged={setProcessing}/> : null}
      {cardOnly ? null : error?.includes(MAILBOX_MESSAGE) && userId ? (
        <MailboxVerification userId={userId} refreshRevision={attempt} onVerified={() => setAttempt(n => n + 1)} />
      ) : error ? (
        <View style={styles.errorBlock}>
          <AppText accessibilityRole="alert" style={[styles.body, { color: t.danger, fontFamily: fonts.body }]}>{`The System couldn't reach the archive — ${error}`}</AppText>
          <Button variant="secondary" label="RETRY" accessibilityLabel="Retry weekly summary" onPress={() => setAttempt(n => n + 1)} />
        </View>
      ) : processing && !processing.canGenerateDebrief && summary === null ? (
        <AppText style={mutedBody}>AI permission is off. Ordinary quests remain available. Saved debriefs appear here when reading is permitted.</AppText>
      ) : !loaded ? (
        <AppText style={mutedBody}>Reading the week&apos;s signs…</AppText>
      ) : (
        <>
          {canGenerate && allowance ? <AppText style={noteStyle}>{weeklyAllowanceLine(allowance)}</AppText> : null}
          {canGenerate && !allowance && allowanceError ? (
            <View style={styles.errorBlock}>
              <AppText style={noteStyle}>{allowanceError}</AppText>
              <Button variant="secondary" label="RETRY" accessibilityLabel="Retry weekly review count" disabled={allowanceReading} onPress={() => void readAllowance(revision.current)} />
            </View>
          ) : null}
          {canGenerate && allowance?.remaining === 0 && generateError !== WEEKLY_LIMIT_MESSAGE ? <AppText style={noteStyle}>{WEEKLY_LIMIT_MESSAGE}</AppText> : null}
          {generateError ? <AppText accessibilityRole="alert" style={[styles.note, { color: t.danger, fontFamily: fonts.body }]}>{generateError}</AppText> : null}
          {summary === null && canGenerate ? (
            <AppText testID="weekly-summary-empty" style={mutedBody}>{WEEKLY_EMPTY_MESSAGE}</AppText>
          ) : (
            <AppText testID="weekly-summary-content" style={mutedBody}>{shown}</AppText>
          )}
          {long ? (
            <Pressable accessibilityRole="button" accessibilityLabel={expanded ? 'SHOW LESS' : 'READ MORE'} onPress={() => setExpanded(v => !v)} style={styles.more}>
              <AppText style={[styles.moreText, { color: t['accent-text'], fontFamily: fonts.display }]}>{expanded ? 'SHOW LESS ↑' : 'READ MORE ↓'}</AppText>
            </Pressable>
          ) : null}
        </>
      )}
    </SignaturePanel>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { flex: 1, fontSize: 12, letterSpacing: 1.2 },
  body: { fontSize: 14, lineHeight: 22 },
  note: { fontSize: 12, lineHeight: 17 },
  errorBlock: { gap: 8 },
  more: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  moreText: { fontSize: 12, letterSpacing: 1 },
});
