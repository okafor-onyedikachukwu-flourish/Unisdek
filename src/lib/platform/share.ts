import type { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** True when files can be handed to other apps (WhatsApp, Drive, email…). */
export const canShareFiles = true;

/** Opens the share sheet for a file. (The web version is in share.web.ts.) */
export async function shareFile(file: File, o: { mimeType: string; dialogTitle: string; UTI?: string }): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("This phone can't share files.");
  await Sharing.shareAsync(file.uri, o);
}
