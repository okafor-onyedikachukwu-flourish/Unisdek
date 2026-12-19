import { initWebFiles } from '../../web/fileSystem';

/** The web version: load the photos kept in the browser before the app starts. */
export async function initPlatform(): Promise<void> {
  await initWebFiles();
}
