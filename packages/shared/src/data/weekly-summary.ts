import { generateWeeklySummary } from '../ai/suggestions';
import { supabase } from '../supabase/client';
import { accountDateKey, mondayDateKey } from '../logic/date-utils';
import {requireDebriefAccess, PROCESSING_ACCESS_MESSAGE, type ProcessingAccess} from './processing-access';
import { requireMailboxProof, MAILBOX_MESSAGE, type MailboxStatus } from './mailbox';
import { authorizationForOwner } from '../supabase/authorization';

/** The code on the error the weekly review limit raises. Stable; the server's wording is not. The proxy sends it as `code` on its 429. */
export const WEEKLY_SUMMARY_LIMIT_CODE = 'weekly-summary-limit';

/** Thrown when the server refuses a generation because both of this week's reviews are used. The screens match on its code, not on text. */
export class WeeklySummaryLimitError extends Error {
  readonly code = WEEKLY_SUMMARY_LIMIT_CODE;
  constructor(message = 'You have used both weekly reviews for this week.') {
    super(message);
    this.name = 'WeeklySummaryLimitError';
  }
}

/** True only for the weekly limit refusal (typed, or carrying the stable code). Wording never decides it. */
export function isWeeklySummaryLimitError(error: unknown): boolean {
  if (error === null || typeof error !== 'object' || Array.isArray(error)) return false;
  return (error as { code?: unknown }).code === WEEKLY_SUMMARY_LIMIT_CODE;
}

async function debriefContext(userId: string, kind: 'read' | 'generate') {
  const mailbox = await requireMailboxProof();
  if (mailbox.userId !== userId) throw new Error(MAILBOX_MESSAGE);
  const access = await requireDebriefAccess(kind);
  if (access.userId !== userId) throw new Error(PROCESSING_ACCESS_MESSAGE);
  const authorization = await authorizationForOwner(userId, PROCESSING_ACCESS_MESSAGE);
  return {access, mailbox, authorization};
}
async function checkAccess(kind: 'read' | 'generate', access: ProcessingAccess, mailbox: MailboxStatus): Promise<void> {
  await requireDebriefAccess(kind, access);
  await requireMailboxProof(mailbox);
}
function provenance(access: ProcessingAccess) {
  return {age_version: access.ageVersion, mailbox_version: access.mailboxVersion,
    consent_version: access.consentVersion, authority_version: access.authorityVersion};
}

/** Read only: withdrawing optional generation permission does not request history deletion. */
export async function fetchSavedWeeklySummary(userId: string, timeZone: string, now: Date = new Date()): Promise<string | null> {
  const {access, mailbox, authorization} = await debriefContext(userId, 'read');
  const weekStart = mondayDateKey(accountDateKey(now, timeZone));
  const {data, error} = await supabase.from('weekly_summaries').select('summary')
    .eq('user_id', userId).eq('week_start', weekStart).setHeader('Authorization', authorization).maybeSingle();
  if (error) throw error;
  await checkAccess('read', access, mailbox);
  return data?.summary ?? null;
}

/** How many of this week's reviews are used, as the server counts them. Shared across devices. */
export interface WeeklyReviewAllowance {
  limit: number;
  used: number;
  remaining: number;
  /** The Monday that starts the current account-local week (yyyy-mm-dd). */
  weekStart: string;
  /** The Monday the count resets (yyyy-mm-dd). */
  resetsOn: string;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWANCE_UNREADABLE = 'Could not read your weekly review count. Try again in a moment.';

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Reads this week's count. Anything that does not add up is refused, so a made-up count is never shown. */
export async function fetchWeeklyReviewAllowance(): Promise<WeeklyReviewAllowance> {
  const { data, error } = await supabase.rpc('get_weekly_review_allowance');
  if (error) throw error;
  const v = data as unknown as Record<string, unknown> | null;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(ALLOWANCE_UNREADABLE);
  const { limit, used, remaining, weekStart, resetsOn } = v;
  if (!isCount(limit) || limit < 1 || !isCount(used) || !isCount(remaining) || used > limit || remaining !== limit - used
    || typeof weekStart !== 'string' || !DATE_KEY.test(weekStart) || typeof resetsOn !== 'string' || !DATE_KEY.test(resetsOn)) {
    throw new Error(ALLOWANCE_UNREADABLE);
  }
  return { limit, used, remaining, weekStart, resetsOn };
}

/**
 * The database writes a habit's scheduled days lazily, one batch each time the app asks for them. The review is built on the
 * server from those rows, so ask for the days up to today first: a day nobody has opened yet would otherwise be missing from the
 * input. Best effort. If this fails the review is still written, and a missing day is never counted as a miss.
 */
async function writeScheduledDays(today: string): Promise<void> {
  try {
    await supabase.rpc('ensure_habit_occurrences', { p_through_date: today });
  } catch {
    // Ignored on purpose: see above.
  }
}

/**
 * The Generate button: one call to the proxy for the current account-local week, then save the result. The server counts
 * the generation inside the proxy (the first one counts), gives it back if the request fails, and refuses with the weekly
 * limit code when both reviews are used, so nothing is reserved here and a refusal writes nothing. Opening the screen never
 * comes through here; it only reads (`fetchSavedWeeklySummary`).
 */
export async function generateWeeklySummaryNow(
  userId: string,
  timeZone: string,
  now: Date = new Date()
): Promise<string> {
  const {access, mailbox, authorization} = await debriefContext(userId, 'generate');
  const today = accountDateKey(now, timeZone);
  const weekStart = mondayDateKey(today);
  await writeScheduledDays(today);

  let summary: string;
  try {
    summary = await generateWeeklySummary(weekStart, {access, mailbox});
  } catch (error) {
    throw isWeeklySummaryLimitError(error) ? new WeeklySummaryLimitError((error as { message?: string }).message) : error;
  }
  await checkAccess('generate', access, mailbox);

  const save = async () => {
    const { data, error } = await supabase
      .from('weekly_summaries')
      .update({ summary, ...provenance(access) })
      .eq('user_id', userId)
      .eq('week_start', weekStart)
      .setHeader('Authorization', authorization)
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  };
  // The common case is the second review of the week, which updates the saved row. The first review of the week has no row
  // yet, so insert it; if another device inserted one in the meantime, take the update path again rather than failing.
  if (!(await save())) {
    const { error: insertError } = await supabase
      .from('weekly_summaries')
      .insert({ user_id: userId, week_start: weekStart, summary, ...provenance(access) })
      .setHeader('Authorization', authorization);
    if (insertError) {
      if (insertError.code !== '23505') throw insertError;
      if (!(await save())) throw insertError;
    }
  }
  await checkAccess('generate', access, mailbox);
  return summary;
}
