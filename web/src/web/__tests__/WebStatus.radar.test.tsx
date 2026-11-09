// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { initialUser, type UserProfile } from '@eiyu/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({
  useEiyu: vi.fn(),
  chart: vi.fn(),
  radius: vi.fn(),
  radar: vi.fn(),
}));

vi.mock('../../store/eiyu-store', () => ({ useEiyu: seen.useEiyu }));
vi.mock('../../store/session-context', () => ({ useSession: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../WebHeatmap', () => ({ default: () => <div /> }));
vi.mock('recharts', () => ({
  RadarChart: (props: { children: ReactNode }) => { seen.chart(props); return <div>{props.children}</div>; },
  Radar: (props: unknown) => { seen.radar(props); return <div />; },
  PolarGrid: () => <div />,
  PolarAngleAxis: () => <div />,
  PolarRadiusAxis: (props: unknown) => { seen.radius(props); return <div />; },
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Tooltip: () => <div />,
}));

import WebStatus from '../WebStatus';

const withLevels = (levels: number[]): UserProfile => ({
  ...initialUser, rank: 'E', timeZone: 'UTC', quests: [], longQuests: [],
  stats: Object.fromEntries((['STR', 'INT', 'DEX', 'WIS', 'CHA'] as const).map((stat, i) =>
    [stat, { ...initialUser.stats[stat], level: levels[i] }])) as UserProfile['stats'],
});

function show(levels: number[]) {
  seen.useEiyu.mockReturnValue({ user: withLevels(levels) });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WebStatus darkMode />
    </QueryClientProvider>,
  );
}

beforeEach(() => { seen.chart.mockClear(); seen.radius.mockClear(); seen.radar.mockClear(); });
afterEach(cleanup);

describe('web Status radar scale', () => {
  it('uses the shared scale: a new hero is drawn against 10, not against its own data', () => {
    show([1, 1, 1, 1, 1]);
    expect(seen.radius.mock.calls[0][0].domain).toEqual([0, 10]);
  });

  it('grows with the data in steps of ten, and past 50', () => {
    show([3, 17, 2, 4, 9]);
    expect(seen.radius.mock.calls[0][0].domain).toEqual([0, 20]);
    cleanup(); seen.radius.mockClear();
    show([51, 1, 1, 1, 1]);
    expect(seen.radius.mock.calls[0][0].domain).toEqual([0, 60]);
  });

  it('keeps the radius axis invisible, so the chart looks the same as before', () => {
    show([1, 1, 1, 1, 1]);
    const axis = seen.radius.mock.calls[0][0];
    expect(axis.tick).toBe(false);
    expect(axis.axisLine).toBe(false);
  });

  it('draws a zero, NaN or negative level as 0 instead of breaking the shape', () => {
    show([0, Number.NaN, -3, 5, 5]);
    const data = seen.chart.mock.calls[0][0].data as { subject: string; value: number }[];
    expect(data.map(point => point.value)).toEqual([0, 0, 0, 5, 5]);
    expect(seen.radius.mock.calls[0][0].domain).toEqual([0, 10]);
  });
});
