import type { WeeklyReviewAllowance } from '../data/weekly-summary';

/** The plain-words text for the weekly review allowance, shared so the web and the phone say the same thing. */

export const WEEKLY_LIMIT_MESSAGE = "You've used both weekly reviews for this week — more on Monday.";
export const WEEKLY_EMPTY_MESSAGE = 'No review yet this week. Tap Generate to write one.';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "2026-09-14" as "Monday, Sep 14". Built by hand from the date parts so the result does not depend on the device's
 * time zone or on Intl support (the phone's JS engine may not have it). Refuses anything that is not a real calendar date.
 */
export function formatWeeklyResetDay(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) throw new Error(`"${dateKey}" is not a date`);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`"${dateKey}" is not a date`);
  }
  return `${WEEKDAYS[date.getUTCDay()]}, ${MONTHS[month - 1]} ${day}`;
}

/** "1 of 2 used this week · resets Monday, Sep 14". */
export function weeklyAllowanceLine(allowance: WeeklyReviewAllowance): string {
  return `${allowance.used} of ${allowance.limit} used this week · resets ${formatWeeklyResetDay(allowance.resetsOn)}`;
}
