import type { File } from 'expo-file-system';

/** In the browser a file can always be downloaded, and shared too where the browser allows. */
export const canShareFiles = true;

/**
 * The web version: the browser's share sheet when it can share files (Chrome on Android, Safari
 * on iPhone: WhatsApp, Drive, email…), otherwise a download.
 */
export async function shareFile(file: File, o: { mimeType: string; dialogTitle: string; UTI?: string }): Promise<void> {
  const blob = await (file as unknown as { blob(): Promise<Blob> }).blob();
  const typed = blob.type === o.mimeType ? blob : new Blob([blob], { type: o.mimeType });
  const shared = new window.File([typed], file.name, { type: o.mimeType });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [shared] })) {
    try {
      await nav.share({ files: [shared], title: o.dialogTitle });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // the teacher closed the share sheet
      // Otherwise download it instead.
    }
  }
  const url = URL.createObjectURL(typed);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
