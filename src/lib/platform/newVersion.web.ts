/**
 * The web version loads each screen's code only when the screen opens. A browser that still runs
 * an older Unisdek (a tab left open, or the offline copy just replaced by a new one) asks for
 * pieces the new version no longer has, and the screen can't open. A reload fixes it.
 */

const RELOADED_AT = 'unisdek-reloaded-for-new-version';

/** True when a screen failed because its code belongs to an older version of Unisdek. */
export function isFromOlderVersion(error: unknown): boolean {
  const e = (error ?? {}) as { name?: string; message?: string };
  if (e.name === 'AsyncRequireError') return true;
  const message = e.message ?? String(error ?? '');
  return /Requiring unknown module|Loading module .* failed|ChunkLoadError|dynamically imported module/i.test(message);
}

/**
 * Reloads the page so the browser opens the newest version. At most once a minute, so that a
 * real fault shows its message instead of reloading again and again. True if it is reloading.
 */
export function openNewestVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    // Storage turned off: reload all the same; the teacher can still tap Try again.
  }
  window.location.reload();
  return true;
}
