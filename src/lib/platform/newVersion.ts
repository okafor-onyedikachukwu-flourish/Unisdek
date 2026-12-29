/**
 * The Android app holds all of its code, so it can never ask for a piece of an older version.
 * Only the web version (newVersion.web.ts) can, after Unisdek has been updated online.
 */
export function isFromOlderVersion(_error: unknown): boolean {
  return false;
}

/** Opens the newest version. Nothing to do on Android. Returns true if the page is reloading. */
export function openNewestVersion(): boolean {
  return false;
}
