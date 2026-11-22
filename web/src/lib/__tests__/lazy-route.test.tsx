// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CHUNK_RELOAD_FLAG, RouteLoadError, installChunkErrorRecovery, lazyPage } from '../lazy-route';

// A page that loads on demand. After a deploy, an open tab asks for a file that no longer exists; the app reloads once to
// pick up the new version, and never in a loop.

const reload = vi.fn();
const deps = () => ({ reload, now: () => Date.now() });
const Page = () => <p>Status page</p>;
const stale = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

beforeEach(() => { window.sessionStorage.clear(); reload.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** True when the promise has not settled after a moment. */
async function staysPending(p: Promise<unknown>): Promise<boolean> {
  let settled = false;
  p.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(r => setTimeout(r, 30));
  return !settled;
}

describe('lazyPage', () => {
  it('gives the router the page component from the loaded module', async () => {
    const { lazy } = lazyPage(async () => ({ default: Page }), deps());
    await expect(lazy()).resolves.toEqual({ Component: Page });
  });

  it('forgets an earlier reload once a page loads', async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(Date.now()));
    await lazyPage(async () => ({ default: Page }), deps()).lazy();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_FLAG)).toBeNull();
  });

  it('reloads once when the file is gone, and keeps the old page meanwhile', async () => {
    const pending = lazyPage(stale, deps()).lazy();
    expect(await staysPending(pending)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_FLAG)).not.toBeNull();
  });

  it('does not reload again right after a reload: it shows the error instead', async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(Date.now() - 2_000));
    await expect(lazyPage(stale, deps()).lazy()).rejects.toThrow('Failed to fetch');
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads again for a later deploy (the flag is old)', async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(Date.now() - 60_000));
    const pending = lazyPage(stale, deps()).lazy();
    expect(await staysPending(pending)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('treats a garbage flag as old', async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, 'banana');
    const pending = lazyPage(stale, deps()).lazy();
    expect(await staysPending(pending)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads when it cannot remember that it did (storage throws): no loop', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(lazyPage(stale, deps()).lazy()).rejects.toThrow('Failed to fetch');
    expect(reload).not.toHaveBeenCalled();
  });

  it('a failing storage does not break a page that loads', async () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(lazyPage(async () => ({ default: Page }), deps()).lazy()).resolves.toEqual({ Component: Page });
  });
});

describe('installChunkErrorRecovery', () => {
  it('reloads once when the preload of a file fails, and keeps the error quiet', () => {
    const off = installChunkErrorRecovery(deps());
    const first = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(first);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(first.defaultPrevented).toBe(true);
    const second = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(second);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
    off();
  });

  it('stops listening when removed', () => {
    installChunkErrorRecovery(deps())();
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('RouteLoadError', () => {
  it('says what happened and reloads on the button', () => {
    render(<RouteLoadError onReload={reload} />);
    expect(screen.getByRole('alert').textContent).toMatch(/could not load/i);
    fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('in a router', () => {
  it('shows the page once it has loaded', async () => {
    const router = createMemoryRouter([{ path: '/status', ...lazyPage(async () => ({ default: Page }), deps()) }], { initialEntries: ['/status'] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText('Status page')).toBeTruthy());
  });

  it('shows the reload message, not a blank page, when the file cannot be loaded', async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(Date.now()));
    const router = createMemoryRouter([{ path: '/status', ...lazyPage(stale, deps()) }], { initialEntries: ['/status'] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/could not load/i));
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy();
  });
});
