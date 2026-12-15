// The post's "link file" step: a pasted link (always available) or, while signed in,
// an upload of the finished file to the server media library (lib/server/uploads.js).
// The returned URL becomes the post record's `data.mediaUrl`. Pure, so it is tested
// in media-link.test.mjs; WorkPanel.svelte wires it to the screen.

/** The upload action is offered only while signed in. */
export const uploadAllowed = (signedIn) => !!signedIn;

/** The media fields an upload result gives the post: { url, name }. The API returns a full
 *  https link when PUBLIC_API_URL is set, else a relative `/v1/media/...` path: a relative one
 *  is made absolute with `base` (the server's base URL), so the stored link works anywhere. */
export function uploadedMedia(result, base = '') {
  let url = String(result?.url || '').trim();
  if (url && base && !/^https?:\/\//i.test(url)) {
    try { url = new URL(url, String(base).trim()).href; } catch { /* keep as given */ }
  }
  return { url, name: String(result?.filename || '').trim() };
}

/** The media fields a pasted link gives: only http(s) links are kept (like the rest of the app). */
export function pasteMedia(url, name = '') {
  const u = String(url || '').trim();
  if (u && !/^https?:\/\//i.test(u)) return { url: '', name: '' };
  return { url: u, name: String(name || '').trim() };
}

/** Put the media link on a saved post record (`data.mediaUrl` / `data.mediaName`).
 *  An empty URL removes both (the post keeps no link). */
export function stampMedia(record, url, name) {
  const u = String(url || '').trim();
  const n = String(name || '').trim();
  const data = { ...(record?.data || {}) };
  if (u) { data.mediaUrl = u; data.mediaName = n; }
  else { delete data.mediaUrl; delete data.mediaName; }
  return { ...record, data };
}

/** The media link a saved post record holds. */
export function mediaOf(record) {
  const data = record?.data || {};
  return { url: data.mediaUrl || '', name: data.mediaName || '' };
}
