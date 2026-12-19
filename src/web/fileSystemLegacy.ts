// The web version has no content:// URIs (they are for installing an Android update).
export async function getContentUriAsync(): Promise<string> {
  throw new Error('Not available in the web version.');
}
