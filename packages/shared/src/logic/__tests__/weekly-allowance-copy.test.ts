import {
  formatWeeklyResetDay, weeklyAllowanceLine, WEEKLY_LIMIT_MESSAGE, WEEKLY_EMPTY_MESSAGE,
} from '../weekly-allowance-copy';

describe('formatWeeklyResetDay', () => {
  it('writes a Monday as weekday, short month and day', () => {
    expect(formatWeeklyResetDay('2026-09-07')).toBe('Monday, Sep 7');
    expect(formatWeeklyResetDay('2026-11-16')).toBe('Monday, Nov 16');
  });

  it('does not depend on the device time zone or on a leading zero', () => {
    expect(formatWeeklyResetDay('2027-01-04')).toBe('Monday, Jan 4');
    expect(formatWeeklyResetDay('2026-12-28')).toBe('Monday, Dec 28');
  });

  it('names the real weekday rather than assuming Monday', () => {
    expect(formatWeeklyResetDay('2026-09-08')).toBe('Tuesday, Sep 8');
  });

  it.each(['', 'soon', '2026-9-7', '2026-13-01', '2026-02-30', '2026-00-10', '20260907'])('refuses %p', bad => {
    expect(() => formatWeeklyResetDay(bad)).toThrow('not a date');
  });
});

describe('weeklyAllowanceLine', () => {
  const week = { limit: 2, weekStart: '2026-09-07', resetsOn: '2026-09-14' };
  it('says how many are used and when the count resets', () => {
    expect(weeklyAllowanceLine({ ...week, used: 0, remaining: 2 })).toBe('0 of 2 used this week · resets Monday, Sep 14');
    expect(weeklyAllowanceLine({ ...week, used: 1, remaining: 1 })).toBe('1 of 2 used this week · resets Monday, Sep 14');
    expect(weeklyAllowanceLine({ ...week, used: 2, remaining: 0 })).toBe('2 of 2 used this week · resets Monday, Sep 14');
  });

  it('uses the limit the server reports, not a fixed 2', () => {
    expect(weeklyAllowanceLine({ ...week, limit: 3, used: 1, remaining: 2 })).toBe('1 of 3 used this week · resets Monday, Sep 14');
  });
});

describe('weekly review messages', () => {
  it('say more come on Monday, not tomorrow', () => {
    expect(WEEKLY_LIMIT_MESSAGE).toMatch(/both weekly reviews/);
    expect(WEEKLY_LIMIT_MESSAGE).toMatch(/Monday/);
    expect(WEEKLY_LIMIT_MESSAGE).not.toMatch(/tomorrow|today/i);
  });

  it('points the empty state at the Generate button', () => {
    expect(WEEKLY_EMPTY_MESSAGE).toMatch(/No review yet this week/);
    expect(WEEKLY_EMPTY_MESSAGE).toMatch(/Generate/);
  });
});
