/** The browser's print dialog can save as PDF, so there is no separate PDF button. */
export const canMakePdf = false;

/** The web version: prints the HTML from a hidden frame, so the app page itself isn't printed. */
export async function printHtml(html: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.setAttribute('aria-hidden', 'true');
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  await new Promise((r) => setTimeout(r, 300)); // let the fonts and drawings lay out
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}
