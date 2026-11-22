// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { RouteObject } from 'react-router-dom';

vi.mock('../lib/supabase', () => ({ supabase: { auth: {} }, createRecoveryAuth: () => ({}) }));
import { routes } from '../router';

// The first download holds the sign-in pages and the Board. The rest of the signed-in area (Status with its charts, the
// chains, Gym, History and the quest form) is fetched when it is first visited.

function all(list: RouteObject[]): RouteObject[] {
  return list.flatMap(route => [route, ...all(route.children ?? [])]);
}
const byPath = (path: string) => all(routes).find(route => route.path === path);

describe('which pages load on demand', () => {
  it.each(['/status', '/longquests', '/gym', '/history', '/quest-editor/:id?'])('%s is fetched on first visit', path => {
    const route = byPath(path);
    expect(route, path).toBeDefined();
    expect(typeof route!.lazy).toBe('function');
    expect(route!.element).toBeUndefined();
    expect(route!.errorElement).toBeDefined();
  });

  it.each(['/', '/auth', '/auth/recovery', '/auth/callback', '/board', '/settings', '/privacy', '/terms'])('%s stays in the first download', path => {
    const route = byPath(path);
    expect(route, path).toBeDefined();
    expect(route!.lazy).toBeUndefined();
    expect(route!.element).toBeDefined();
  });
});
