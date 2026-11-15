import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip } from 'recharts';
import {
  radarScaleMax, STAT_COLORS, STATS, RANK_CONFIG, tintSecondaryText, type Stat, type UserProfile,
  fetchWeeklyReview, generateWeeklySummaryNow, fetchWeeklyReviewAllowance, isWeeklySummaryLimitError, formatError,
  weeklyAllowanceLine, WEEKLY_LIMIT_MESSAGE, WEEKLY_EMPTY_MESSAGE, splitReviewParagraphs,
  subscribeMailboxChanges, MAILBOX_MESSAGE,
  fetchProcessingAccess, fetchSavedWeeklySummary, fetchMailboxStatus,
  subscribeProcessingAccessChanges, PROCESSING_ACCESS_MESSAGE, type ProcessingAccess,
} from '@eiyu/shared';
import { WEEKLY_REVIEW_COPY } from '@eiyu/shared';
import { StatIcon, SparkleIcon } from '../Icons';
import { useEiyu } from '../store/eiyu-store';
import { useSession } from '../store/session-context';
import SignaturePanel from '../SignaturePanel';
import WebHeatmap from './WebHeatmap';
import WeeklyReviewMatrix from './WeeklyReviewMatrix';
import SkillsPanel from './SkillsPanel';
import MailboxVerification from './MailboxVerification';
import {DebriefConsent} from './DebriefConsent';

export type StatusTab = 'hero' | 'stats' | 'weekly' | 'skills';
const STATUS_TABS: StatusTab[] = ['hero', 'stats', 'weekly', 'skills'];
const TAB_LABELS: Record<StatusTab, string> = { hero: 'HERO', stats: 'STATS', weekly: 'WEEKLY REVIEW', skills: 'SKILLS' };

interface Props {
  darkMode: boolean;
  /** Which tab opens first; the Board's View all asks for 'skills'. */
  initialTab?: StatusTab;
}

function AiSummary({ userId, timeZone }: { userId: string; timeZone: string }) {
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const generatingNow = useRef(false);
  const [mailboxGate, setMailboxGate] = useState(false);
  const [processing, setProcessing] = useState<ProcessingAccess | null>(null);
  const queryClient = useQueryClient();
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);
  const { data: summary, isPending, isFetching, fetchStatus, error, errorUpdatedAt, refetch } = useQuery({
    queryKey: ['weeklySummary', userId],
    queryFn: async ({signal}) => {
      const current = revision.current;
      const access = await fetchProcessingAccess();
      if (signal.aborted || revision.current !== current) throw new Error('Permission check changed.');
      if (access.userId !== userId) throw new Error(PROCESSING_ACCESS_MESSAGE);
      setProcessing(access);
      // Opening only reads. A review is written when the person taps Generate, never on open.
      if (access.canGenerateDebrief || access.canReadDebrief) return fetchSavedWeeklySummary(userId, timeZone);
      const mailbox = await fetchMailboxStatus();
      if (signal.aborted || revision.current !== current || mailbox.userId !== userId) throw new Error(PROCESSING_ACCESS_MESSAGE);
      throw new Error(!mailbox.verified ? MAILBOX_MESSAGE : PROCESSING_ACCESS_MESSAGE);
    },
    enabled: !!userId,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const canGenerate = !!processing?.canGenerateDebrief;
  // How many of this week's reviews are used, as the server counts them. A failed re-read hides the old number rather than
  // showing one that may be stale.
  const allowanceQuery = useQuery({
    queryKey: ['weeklyAllowance', userId],
    queryFn: () => fetchWeeklyReviewAllowance(),
    enabled: !!userId && canGenerate,
    staleTime: 0,
  });
  const allowance = allowanceQuery.isError ? undefined : allowanceQuery.data;
  const mailboxError = !!error && formatError(error).includes(MAILBOX_MESSAGE);
  const rechecking = isPending || isFetching || fetchStatus === 'paused';
  useEffect(() => {
    if (!rechecking) setMailboxGate(mailboxError);
  }, [rechecking, mailboxError]);
  useEffect(() => subscribeMailboxChanges(() => {
    revision.current++;
    void queryClient.resetQueries({ queryKey: ['weeklySummary', userId] });
  }), [queryClient, userId]);
  // Keep the last access while it is re-read: the Turn on card saves in two steps and each step lands here, so
  // clearing it would remove the card between the steps. The re-read replaces it a moment later.
  useEffect(() => subscribeProcessingAccessChanges(() => {
    revision.current++;
    void queryClient.resetQueries({queryKey: ['weeklySummary', userId]});
  }), [queryClient, userId]);
  // While the two boxes are not both on, the card is the one thing to act on. Saved history still shows under it.
  const showCard = !!processing && !(processing.ageConsent && processing.aiConsent);
  const cardOnly = showCard && !processing?.canReadDebrief;

  const paragraphs = splitReviewParagraphs(summary);

  const hasReview = typeof summary === 'string';
  const canTap = canGenerate && !generating && !rechecking && !!allowance && allowance.remaining > 0 && !allowanceQuery.isFetching;

  const handleGenerate = async () => {
    if (generatingNow.current || !canTap) return;
    generatingNow.current = true;
    const current = revision.current;
    setGenerating(true);
    setGenerateError(null);
    try {
      const next = await generateWeeklySummaryNow(userId, timeZone);
      if (revision.current === current) queryClient.setQueryData(['weeklySummary', userId], next);
    } catch (err) {
      if (revision.current === current) setGenerateError(isWeeklySummaryLimitError(err) ? WEEKLY_LIMIT_MESSAGE : formatError(err));
    } finally {
      generatingNow.current = false;
      setGenerating(false);
      // Whatever happened, read the count again: a refused or failed try is given back by the server, so it may not have moved.
      void queryClient.invalidateQueries({ queryKey: ['weeklyAllowance', userId] });
    }
  };

  return (
    <SignaturePanel style={{ padding: '14px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span aria-hidden="true" style={{ display: 'flex' }}>
          <SparkleIcon size={15} />
        </span>
        <span style={{ flex: 1, fontFamily: 'Rajdhani', fontSize: 12, fontWeight: 700, color: 'var(--c-accent-text)', letterSpacing: '0.1em' }}>WEEKLY DEBRIEF</span>
        <button
          onClick={() => void handleGenerate()}
          disabled={!canTap}
          aria-label={hasReview ? 'Regenerate weekly review' : 'Generate weekly review'}
          className="btn-secondary"
          style={{ minHeight: 30, padding: '4px 10px', fontSize: 11 }}
        >
          {generating ? 'GENERATING…' : hasReview ? '↻ REGENERATE' : 'GENERATE REVIEW'}
        </button>
      </div>
      {processing && <DebriefConsent userId={userId} access={processing} onChanged={setProcessing}/>}
      {cardOnly ? null : mailboxError || (mailboxGate && rechecking) ? (
        <MailboxVerification key={userId} userId={userId} refreshRevision={errorUpdatedAt} onVerified={() => { void refetch(); }} />
      ) : rechecking ? (
        <p style={{ fontFamily: 'Inter', fontSize: 13, color: 'var(--c-muted-flat)', lineHeight: 1.6, margin: 0 }}>Reading the week&apos;s signs…</p>
      ) : error ? (
        <div className="status-query-error" role="alert">
          <span>The System couldn&apos;t reach the archive — {formatError(error)}</span>
          <button className="btn-secondary" onClick={() => void refetch()}>RETRY</button>
        </div>
      ) : (
        <>
          {!canGenerate && <p>AI permission is off. Ordinary quests remain available. Saved debriefs appear here when reading is permitted.</p>}
          {canGenerate && (allowance ? (
            <p style={{ fontFamily: 'Inter', fontSize: 12, color: 'var(--c-dim-flat)', lineHeight: 1.5, margin: '0 0 6px' }}>{weeklyAllowanceLine(allowance)}</p>
          ) : allowanceQuery.isError ? (
            <p style={{ fontFamily: 'Inter', fontSize: 12, color: 'var(--c-dim-flat)', lineHeight: 1.5, margin: '0 0 6px' }}>
              {formatError(allowanceQuery.error)}{' '}
              <button className="btn-secondary" aria-label="Retry weekly review count" onClick={() => void allowanceQuery.refetch()} style={{ minHeight: 24, padding: '2px 8px', fontSize: 11 }}>RETRY</button>
            </p>
          ) : null)}
          {canGenerate && allowance?.remaining === 0 && generateError !== WEEKLY_LIMIT_MESSAGE && (
            <p style={{ fontFamily: 'Inter', fontSize: 12, color: 'var(--c-muted-flat)', lineHeight: 1.5, margin: '0 0 6px' }}>{WEEKLY_LIMIT_MESSAGE}</p>
          )}
          {generateError && <p role="alert" style={{ fontFamily: 'Inter', fontSize: 12, color: 'var(--c-danger)', lineHeight: 1.5, margin: '0 0 6px' }}>{generateError}</p>}
          {canGenerate && !hasReview && <p style={{ fontFamily: 'Inter', fontSize: 13, color: 'var(--c-muted-flat)', lineHeight: 1.6, margin: 0 }}>{WEEKLY_EMPTY_MESSAGE}</p>}
          {paragraphs.map((paragraph, index) => (
            <p key={index} data-testid={`weekly-summary-paragraph-${index}`}
              style={{ fontFamily: 'Inter', fontSize: 13, color: 'var(--c-muted-flat)', lineHeight: 1.6, margin: index === 0 ? 0 : '10px 0 0' }}>
              {paragraph}
            </p>
          ))}
        </>
      )}
    </SignaturePanel>
  );
}

function StatBar({ stat, user, isFirst, darkMode }: { stat: Stat; user: UserProfile; isFirst: boolean; darkMode: boolean }) {
  const s = user.stats[stat];
  const pct = Math.min(100, (s.xp / s.xpMax) * 100);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0', borderTop: isFirst ? 'none' : '1px solid var(--c-divider-flat)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <StatIcon stat={stat} size={13} />
        <span style={{ fontFamily: 'Rajdhani', fontSize: 12, fontWeight: 700, color: STAT_COLORS[stat], letterSpacing: '0.08em', flex: 1 }}>{stat}</span>
        <span style={{ fontFamily: 'JetBrains Mono', fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>Lv.{s.level}</span>
        <span style={{ fontFamily: 'Inter', fontSize: 11, color: tintSecondaryText(STAT_COLORS[stat], darkMode) }}>{s.xp}/{s.xpMax} XP</span>
      </div>
      <div style={{ height: 6, borderRadius: 4, background: 'var(--c-track)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: '100%', transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})`, transformOrigin: 'left', background: STAT_COLORS[stat], borderRadius: 4, transition: 'transform var(--dur-slow) var(--ease-in-out)', boxShadow: `0 0 6px ${STAT_COLORS[stat]}55` }} />
      </div>
    </div>
  );
}

export default function WebStatus({ darkMode, initialTab }: Props) {
  const { user, skills, skillsReady, skillsError, retrySkills } = useEiyu();
  const { user: authUser } = useSession();
  const userId = authUser?.id;
  const [tab, setTab] = useState<StatusTab>(initialTab ?? 'stats');
  const rankCfg = RANK_CONFIG[user.rank];

  const weeklyReviewQuery = useQuery({
    queryKey: ['weeklyReview', userId],
    queryFn: () => fetchWeeklyReview(userId!, user.timeZone),
    enabled: !!userId && tab === 'weekly',
  });

  // The same scale rule as the phone: the highest level rounded up to ten, never below 10. A level that is not a usable number draws as 0.
  const radarData = STATS.map(stat => {
    const level = user.stats[stat].level;
    return { subject: stat, value: Number.isFinite(level) ? Math.max(0, level) : 0 };
  });
  const radarMax = radarScaleMax(radarData.map(point => point.value));

  // The chart reads the theme tokens, so it follows the theme without a JS colour table.
  const radarAccent = 'var(--c-accent)';
  const radarLabel = 'var(--c-accent-text)';
  const radarFill = 'color-mix(in srgb, var(--c-accent) 12%, transparent)';
  const gridStroke = 'var(--c-divider-flat)';

  return (
    <div className="status-layout">
        {/* Tab toggle — crisp bordered segmented control */}
        <div className="status-tabs" role="tablist" aria-label="Status views">
          {STATUS_TABS.map(t => (
            <button key={t} className={t === 'hero' ? 'status-hero-tab' : undefined} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} style={{
              flex: 1, padding: '9px 16px',
              borderRadius: 4,
              background: tab === t ? 'var(--c-accent-glass)' : 'transparent',
              border: `1px solid ${tab === t ? 'var(--c-accent-border)' : 'transparent'}`,
              fontFamily: 'Rajdhani', fontSize: 12, fontWeight: 700,
              color: tab === t ? 'var(--c-accent-text)' : 'var(--c-muted-flat)',
              letterSpacing: '0.1em', cursor: 'pointer', transition: 'background-color var(--dur-fast) ease, border-color var(--dur-fast) ease, color var(--dur-fast) ease',
            }}>
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>


      {/* Left panel */}
      <div className={`status-hero-panel${tab === 'hero' ? ' is-active' : ''}`} style={{ flexDirection: 'column', gap: 16 }}>
        {/* Rank badge — signature panel (redesign spec sections 3, 8.2) */}
        <SignaturePanel style={{ padding: '20px', textAlign: 'center' }}>
          <div style={{ fontFamily: 'Rajdhani', fontSize: 11, fontWeight: 600, letterSpacing: '0.16em', color: 'var(--c-dim-flat)', marginBottom: 12 }}>HERO RANK</div>
          <div style={{
            width: 72, height: 72, borderRadius: 18, margin: '0 auto 12px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: rankCfg.bg, border: `2.5px solid ${rankCfg.color}`,
            fontFamily: 'Rajdhani', fontSize: 32, fontWeight: 700, color: rankCfg.color,
            boxShadow: `0 0 28px ${rankCfg.glow}`,
          }}>{user.rank}</div>
          <div style={{ fontFamily: 'Rajdhani', fontSize: 15, fontWeight: 700, color: 'var(--c-text)', letterSpacing: '0.08em' }}>{user.name}</div>
          <div style={{ fontFamily: 'Inter', fontSize: 12, color: 'var(--c-muted-flat)', marginTop: 3 }}>{user.userClass}</div>
        </SignaturePanel>

        {/* Radar chart — plain/grouping (redesign spec section 8.2: chart carries its own visual weight, no border) */}
        <div>
          <div style={{ fontFamily: 'Rajdhani', fontSize: 11, fontWeight: 600, letterSpacing: '0.12em', color: 'var(--c-dim-flat)', marginBottom: 8 }}>STAT OVERVIEW</div>
          <ResponsiveContainer width="100%" height={220}>
            <RadarChart cx="50%" cy="50%" outerRadius="72%" data={radarData}>
              <PolarGrid stroke={gridStroke} strokeDasharray="3 3" />
              <PolarAngleAxis
                dataKey="subject"
                tick={{ fontFamily: 'Rajdhani', fontSize: 11, fontWeight: 700, fill: radarLabel, letterSpacing: '0.1em' }}
              />
              <PolarRadiusAxis domain={[0, radarMax]} tick={false} axisLine={false} />
              <Radar name="Stats" dataKey="value" stroke={radarAccent} fill={radarFill} strokeWidth={2} dot={{ r: 3, fill: radarAccent }} />
              <Tooltip
                contentStyle={{ background: 'var(--c-modal)', border: '1px solid var(--c-panel-border)', borderRadius: 4, fontFamily: 'JetBrains Mono', fontSize: 13, color: 'var(--c-text)' }}
                formatter={(v: unknown) => [`Lv.${v}`, 'Level']}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Right panel */}
      <div className={`status-content${tab === 'hero' ? ' is-hidden' : ''}`} style={{ flexDirection: 'column', gap: 16 }}>
        {tab === 'stats' && (
          <div>
            <div style={{ fontFamily: 'Rajdhani', fontSize: 11, fontWeight: 600, letterSpacing: '0.12em', color: 'var(--c-dim-flat)', marginBottom: 6 }}>ATTRIBUTE PROGRESS</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {STATS.map((stat, i) => <StatBar key={stat} stat={stat} user={user} isFirst={i === 0} darkMode={darkMode} />)}
            </div>
          </div>
        )}

        {tab === 'stats' && <WebHeatmap userId={userId} timeZone={user.timeZone} />}

        {tab === 'weekly' && (
          <>
            <div>
              <div style={{ fontFamily: 'Rajdhani', fontSize: 11, fontWeight: 600, letterSpacing: '0.12em', color: 'var(--c-dim-flat)', marginBottom: 14 }}>LAST 7 DAYS</div>
              {weeklyReviewQuery.isPending ? (
                <div style={{ fontFamily: 'Inter', fontSize: 13, color: 'var(--c-dim-flat)', padding: '12px 0' }}>Reading the week…</div>
              ) : weeklyReviewQuery.error ? (
                <div className="status-query-error" role="alert">
                  <span>{WEEKLY_REVIEW_COPY.error}</span>
                  <button className="btn-secondary" onClick={() => void weeklyReviewQuery.refetch()}>RETRY</button>
                </div>
              ) : (
                <WeeklyReviewMatrix data={weeklyReviewQuery.data ?? []} timeZone={user.timeZone} />
              )}
            </div>

            {/* AI summary — signature panel (redesign spec section 8.3) */}
            {userId && <AiSummary userId={userId} timeZone={user.timeZone} />}
          </>
        )}

        {tab === 'skills' && <SkillsPanel skills={skills} ready={skillsReady} error={skillsError} onRetry={() => void retrySkills()} />}
      </div>
    </div>
  );
}
