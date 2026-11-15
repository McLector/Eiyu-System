// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { initialUser, type Skill } from '@eiyu/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Skills tab in Status: every skill with its tier, level, bar and XP, and the paused ones dimmed.

const store = vi.hoisted(() => ({ useEiyu: vi.fn(), retrySkills: vi.fn() }));
vi.mock('../../store/eiyu-store', () => ({ useEiyu: store.useEiyu }));
vi.mock('../../store/session-context', () => ({ useSession: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../WebHeatmap', () => ({ default: () => <div data-testid="heatmap" /> }));
vi.mock('recharts', () => ({
  RadarChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Radar: () => <div />,
  PolarGrid: () => <div />,
  PolarAngleAxis: () => <div />,
  PolarRadiusAxis: () => <div />,
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Tooltip: () => <div />,
}));

import WebStatus from '../WebStatus';

afterEach(cleanup);

const skill = (id: string, over: Partial<Skill> = {}): Skill => ({ id, habitId: `h-${id}`, name: `Skill ${id}`, tracking: true, xp: 0, ...over });

function mount(state: { skills?: Skill[]; skillsReady?: boolean; skillsError?: string | null } = {}, initialTab?: 'skills') {
  store.useEiyu.mockReturnValue({
    user: { ...initialUser, timeZone: 'UTC', rank: 'E', quests: [], longQuests: [] },
    skills: state.skills ?? [], skillsReady: state.skillsReady ?? true, skillsError: state.skillsError ?? null, retrySkills: store.retrySkills,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><WebStatus darkMode initialTab={initialTab} /></QueryClientProvider>);
}
const tab = (name: string) => screen.getByRole('tab', { name });
const openSkills = async () => { await userEvent.setup().click(tab('SKILLS')); };
const rows = () => screen.queryAllByRole('listitem');

beforeEach(() => { store.useEiyu.mockReset(); store.retrySkills.mockReset().mockResolvedValue(undefined); });

describe('the Skills tab', () => {
  it('is the fourth tab, after the weekly review', () => {
    mount();
    expect(screen.getAllByRole('tab').map(item => item.textContent)).toEqual(['HERO', 'STATS', 'WEEKLY REVIEW', 'SKILLS']);
  });

  it('opens on Stats and shows no skills until the tab is chosen', () => {
    mount({ skills: [skill('a')] });
    expect(tab('STATS')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Skill a')).toBeNull();
  });

  it('can open straight onto Skills (the Board\'s View all)', () => {
    mount({ skills: [skill('a')] }, 'skills');
    expect(tab('SKILLS')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Skill a')).toBeInTheDocument();
  });

  it('says how many skills there are and how many are paused', async () => {
    mount({ skills: [skill('a'), skill('b'), skill('c'), skill('d'), skill('e', { tracking: false })] });
    await openSkills();
    expect(screen.getByText('5 skills · 1 paused')).toBeInTheDocument();
  });

  it('says "1 skill" for a single skill, with no paused count when none is paused', async () => {
    mount({ skills: [skill('a')] });
    await openSkills();
    expect(screen.getByText('1 skill')).toBeInTheDocument();
  });

  it('shows the tier and level in it, a bar and the XP for a skill that is part way through a level', async () => {
    mount({ skills: [skill('a', { name: 'Piano', xp: 1115 })] });
    await openSkills();
    const row = rows()[0];
    expect(within(row).getByText('Piano')).toBeInTheDocument();
    expect(within(row).getByText('Lv.7')).toBeInTheDocument();
    expect(within(row).getByText('Novice 7')).toBeInTheDocument();
    expect(within(row).getByText('140/250')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar', { name: 'Piano XP progress' })).toHaveAttribute('aria-valuenow', '56');
  });

  it('shows a new skill as Novice 1 with an empty bar', async () => {
    mount({ skills: [skill('a', { name: 'New', xp: 0 })] });
    await openSkills();
    const row = rows()[0];
    expect(within(row).getByText('Lv.1')).toBeInTheDocument();
    expect(within(row).getByText('Novice 1')).toBeInTheDocument();
    expect(within(row).getByText('0/100')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  it('at the top, stops at level 60 with a full bar and keeps counting the XP', async () => {
    mount({ skills: [skill('a', { name: 'Master', xp: 5_000_000 })] });
    await openSkills();
    const row = rows()[0];
    expect(within(row).getByText('Lv.60')).toBeInTheDocument();
    expect(within(row).getByText('Transcendent 10')).toBeInTheDocument();
    expect(within(row).getByText('MAX · 5,000,000')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });

  it('lists tracked skills by XP first and paused skills after them, with a Paused tag and a dimmed row', async () => {
    mount({ skills: [skill('p', { name: 'Paused one', xp: 900, tracking: false }), skill('a', { name: 'Low', xp: 10 }), skill('b', { name: 'High', xp: 500 })] });
    await openSkills();
    expect(rows().map(row => within(row).getByTestId('skill-name').textContent)).toEqual(['High', 'Low', 'Paused one']);
    const paused = rows()[2];
    expect(within(paused).getByText('Paused')).toBeInTheDocument();
    expect(paused).toHaveClass('is-paused');
    expect(within(paused).getByText(/^Lv\.\d+$/)).toBeInTheDocument();
    expect(within(rows()[0]).queryByText('Paused')).toBeNull();
  });

  it('keeps a very long name on one line and names it in full for a pointer', async () => {
    const long = 'B'.repeat(80);
    mount({ skills: [skill('a', { name: long })] });
    await openSkills();
    const name = within(rows()[0]).getByTestId('skill-name');
    expect(name).toHaveAttribute('title', long);
    expect(name).toHaveClass('status-skill-name');
  });
});

describe('the Skills tab when there is nothing to list', () => {
  it('with no skills, explains how to get one and has no summary line or list', async () => {
    mount({ skills: [] });
    await openSkills();
    expect(screen.getAllByText('No skills yet')).toHaveLength(1);
    expect(screen.getByText(/switch on track as skill when you edit a daily quest/i)).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
  });

  it('while the skills are loading, says so and does not claim there are none', async () => {
    mount({ skills: [], skillsReady: false });
    await openSkills();
    expect(screen.getByText('Loading skills…')).toBeInTheDocument();
    expect(screen.queryByText('No skills yet')).toBeNull();
  });

  it('after a failed read, shows the error with a retry and does not claim there are none', async () => {
    mount({ skills: [], skillsReady: false, skillsError: 'Network request failed' });
    await openSkills();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load skills/i);
    expect(screen.queryByText('No skills yet')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'RETRY' }));
    expect(store.retrySkills).toHaveBeenCalledTimes(1);
  });

  it('keeps showing skills it already has when a later refresh fails', async () => {
    mount({ skills: [skill('a')], skillsReady: true, skillsError: 'Network request failed' });
    await openSkills();
    expect(screen.getByText('Skill a')).toBeInTheDocument();
  });
});
