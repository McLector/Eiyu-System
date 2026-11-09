import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../supabase/client';
import { Stat } from '../types/eiyu';
import {requireDebriefAccess, PROCESSING_ACCESS_MESSAGE, type ProcessingAccess} from '../data/processing-access';
import { requireMailboxProof, MAILBOX_MESSAGE, type MailboxStatus } from '../data/mailbox';
import { authorizationForOwner } from '../supabase/authorization';

interface AiProxyError {
  error: string;
}

/**
 * On a non-2xx response, supabase-js throws a FunctionsHttpError whose own
 * `.message` is always the generic "Edge Function returned a non-2xx status
 * code" - it never reads the response body. ai-proxy always returns a JSON
 * `{ error }` body on failure, so read that back out here; fall back to the
 * SDK's error unchanged for anything that isn't a parseable HTTP error body
 * (a network-level FunctionsFetchError/FunctionsRelayError, or a body that
 * isn't the shape we expect).
 */
async function toAiProxyError(error: unknown): Promise<Error> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (body && typeof body === 'object' && typeof body.error === 'string') {
        // A stable `code` (for example the weekly review limit) rides along so callers never match on wording.
        return typeof body.code === 'string' ? Object.assign(new Error(body.error), { code: body.code }) : new Error(body.error);
      }
    } catch {
      // Response body wasn't parseable JSON - fall through.
    }
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** Active weekly requests retain their client timeout. Legacy suggestion-cache
 * constants/pure helpers remain for compatibility; the stage entry point below
 * does not read or recreate persistent caches. */

export const AI_TIMEOUT_MS = 20_000;
export const AI_SUGGESTIONS_STORAGE_KEY = 'eiyu:ai-suggestions';
export const SUGGESTION_TTL_MS = 24 * 60 * 60 * 1000;

export interface CachedSuggestions {
  at: number;
  value: string[];
}

export type SuggestionCache = Record<string, CachedSuggestions>;

export type SuggestionAction = 'stage-breakdown';

/** Pure: normalized cache key - case/whitespace-insensitive per input. */
export function suggestionCacheKey(
  action: SuggestionAction,
  name: string,
  stat: Stat
): string {
  return `${action}:${stat}:${name.trim().toLowerCase()}`;
}

/** Pure: a cache entry is usable only if fresh AND structurally sane. */
export function isFreshSuggestions(
  entry: CachedSuggestions | undefined,
  now: number = Date.now()
): entry is CachedSuggestions {
  return (
    !!entry &&
    typeof entry.at === 'number' &&
    now - entry.at < SUGGESTION_TTL_MS &&
    Array.isArray(entry.value)
  );
}

/**
 * invoke + hard timeout. The underlying request is not aborted (supabase-js
 * has no signal plumbing here) but the caller regains control immediately.
 */
async function invokeAiProxy<T>(body: Record<string, unknown>, authorization?: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The AI took too long to respond. Try again in a moment.')),
      AI_TIMEOUT_MS
    );
  });
  try {
    return await Promise.race([
      (async () => {
        const { data, error } = await supabase.functions.invoke('ai-proxy', { body, ...(authorization ? {headers: {Authorization: authorization}} : {}) });
        if (error) throw await toAiProxyError(error);
        if (data && typeof data === 'object' && 'error' in data) {
          throw new Error((data as AiProxyError).error);
        }
        return data as T;
      })(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const MAX_SUGGESTED_STAGES = 6;

/** What someone sees when stage suggestions are refused for access. The weekly review has its own wording for the same checks. */
export const STAGE_SUGGESTION_ACCESS_MESSAGE = 'Stage suggestions need the 18+ box, the AI agreement and a verified email. Turn it on from the Status page.';
export const STAGE_SUGGESTION_MAILBOX_MESSAGE = 'Verify your email to use stage suggestions.';

/**
 * The access checks are shared with the weekly review and speak in its words ("Weekly review needs…"). For stage
 * suggestions the same refusals are restated about stage suggestions; any other failure passes through unchanged.
 */
async function inStageWords<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Error && error.message === PROCESSING_ACCESS_MESSAGE) throw new Error(STAGE_SUGGESTION_ACCESS_MESSAGE);
    if (error instanceof Error && error.message === MAILBOX_MESSAGE) throw new Error(STAGE_SUGGESTION_MAILBOX_MESSAGE);
    throw error;
  }
}

/**
 * Ask the AI to break a chain into ordered stages. Same access rules as the weekly review: the 18+ box, the AI
 * agreement and a verified mailbox, checked before the request, pinned to the account that asked, and checked again
 * before the answer is used. Only the quest name and stat are sent, with the captured access revisions the server
 * compares. The retired suggestion cache is never read or written.
 */
export async function suggestStages(
  questName: string,
  stat: Stat,
  expected?: {access: ProcessingAccess; mailbox: Pick<MailboxStatus, 'userId' | 'version'>}
): Promise<string[]> {
  const name = questName.trim();
  if (!name) throw new Error('Give the chain a name first.');
  const mailbox = await inStageWords(() => requireMailboxProof(expected?.mailbox));
  const access = await inStageWords(() => requireDebriefAccess('generate', expected?.access));
  if (mailbox.userId !== access.userId) throw new Error(STAGE_SUGGESTION_MAILBOX_MESSAGE);
  const authorization = await authorizationForOwner(access.userId, STAGE_SUGGESTION_ACCESS_MESSAGE);
  await inStageWords(() => requireDebriefAccess('generate', access));
  await inStageWords(() => requireMailboxProof(mailbox));
  const data = await invokeAiProxy<{ stages?: unknown }>({
    action: 'stage-breakdown',
    questName: name,
    stat,
    processingAccess: {contractVersion: 1, ageVersion: access.ageVersion, mailboxVersion: access.mailboxVersion,
      consentVersion: access.consentVersion, authorityVersion: access.authorityVersion},
  }, authorization);
  await inStageWords(() => requireDebriefAccess('generate', access));
  await inStageWords(() => requireMailboxProof(mailbox));
  const stages = Array.isArray(data?.stages)
    ? data.stages.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, MAX_SUGGESTED_STAGES)
    : [];
  if (!stages.length) throw new Error('No stages were suggested. Try again.');
  return stages;
}

/** No longer sent: the server builds the weekly evidence. Kept as an exported type for older callers. */
export interface WeeklySummaryHabitDatum {
  name: string;
  stat: Stat;
  fullCount: number;
  easyCount: number;
}

/**
 * R-60: raw call to the ai-proxy for a weekly summary paragraph - generate-once-per-week caching lives in data/weekly-summary.ts, so no local TTL cache here.
 * The body is metadata only: the week and the captured processing revisions. Habit text and totals are built on the server.
 */
export async function generateWeeklySummary(
  weekStart: string,
  expected?: {access: ProcessingAccess; mailbox: Pick<MailboxStatus, 'userId' | 'version'>}
): Promise<string> {
  const mailbox = await requireMailboxProof(expected?.mailbox);
  const access = await requireDebriefAccess('generate', expected?.access);
  if (mailbox.userId !== access.userId) throw new Error('Verify your email to access your weekly debrief.');
  const authorization = await authorizationForOwner(access.userId, PROCESSING_ACCESS_MESSAGE);
  await requireDebriefAccess('generate', access);
  await requireMailboxProof(mailbox);
  const data = await invokeAiProxy<{ summary?: string }>({
    action: 'weekly-summary',
    weekStart,
    processingAccess: {contractVersion: 1, ageVersion: access.ageVersion, mailboxVersion: access.mailboxVersion,
      consentVersion: access.consentVersion, authorityVersion: access.authorityVersion},
  }, authorization);
  if (!data?.summary) throw new Error('No summary returned');
  await requireDebriefAccess('generate', access);
  await requireMailboxProof(mailbox);
  return data.summary;
}
