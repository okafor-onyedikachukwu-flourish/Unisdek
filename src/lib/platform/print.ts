import * as Print from 'expo-print';

/** True when a PDF file can be made to share (the web version prints instead: save as PDF there). */
export const canMakePdf = true;

/** Opens the print dialog for a page of HTML. (The web version is in print.web.ts.) */
export async function printHtml(html: string, size: { width: number; height: number }): Promise<void> {
  await Print.printAsync({ html, ...size });
}
