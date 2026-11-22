import type { ComponentType, ReactElement } from 'react';

/**
 * Pages that load on demand keep the first download small. After a deploy, a tab that was already open asks for a file
 * that no longer exists (the host answers with the index page, so it fails as a bad script, not a 404). The cure is one
 * reload to pick up the new version. A reload that did not help must not repeat, so the time of the last one is kept for
 * ten seconds, and a storage that cannot remember it means no reload at all.
 */
export const CHUNK_RELOAD_FLAG = 'eiyu-chunk-reload';
const RELOAD_WINDOW_MS = 10_000;

interface RecoveryDeps {
  reload: () => void;
  now: () => number;
}
const defaultDeps: RecoveryDeps = { reload: () => window.location.reload(), now: () => Date.now() };

/** Starts the one reload when it is allowed. Returns whether it did. */
function reloadOnce(deps: RecoveryDeps): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_FLAG));
    if (Number.isFinite(last) && last > 0 && deps.now() - last < RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(deps.now()));
  } catch {
    return false;
  }
  deps.reload();
  return true;
}

function forgetReload(): void {
  try { window.sessionStorage.removeItem(CHUNK_RELOAD_FLAG); } catch { /* Nothing to forget. */ }
}

export function RouteLoadError({ onReload = () => window.location.reload() }: { onReload?: () => void }) {
  return (
    <div role="alert" style={{ margin: '4rem auto', maxWidth: '28rem', textAlign: 'center', padding: '0 1rem' }}>
      <p>This page could not load. Eiyu may have been updated since you opened it.</p>
      <button type="button" onClick={onReload} style={{ marginTop: '1rem' }}>Reload</button>
    </div>
  );
}

/** A route whose page is fetched when it is first visited. The old page stays up until the new one is ready. */
export function lazyPage(
  load: () => Promise<{ default: ComponentType }>,
  deps: RecoveryDeps = defaultDeps,
): { lazy: () => Promise<{ Component: ComponentType }>; errorElement: ReactElement } {
  return {
    lazy: async () => {
      try {
        const loaded = await load();
        forgetReload();
        return { Component: loaded.default };
      } catch (error) {
        // The page reloads, so this never answers: the router keeps the page that is showing until then.
        if (reloadOnce(deps)) return new Promise<never>(() => {});
        throw error;
      }
    },
    errorElement: <RouteLoadError />,
  };
}

/** Vite reports a failed file preload as an event. Answers it the same way. Returns the function that stops listening. */
export function installChunkErrorRecovery(deps: RecoveryDeps = defaultDeps): () => void {
  const onError = (event: Event) => { if (reloadOnce(deps)) event.preventDefault(); };
  window.addEventListener('vite:preloadError', onError);
  return () => window.removeEventListener('vite:preloadError', onError);
}
