// The publish status card (GET /v1/admin/publish/status), display-only: it shows the state,
// whether content changes are pending, when the site was last published and why the last
// attempt failed. There is no rebuild button (the rebuild is asked for later). Pure mapping,
// tested in publish.test.mjs; the Maltese text lives in strings.js (PUBLISH).

const STATES = ['idle', 'building', 'failed'];

/** The status answer → what the card renders; null when the answer is missing or damaged. */
export function publishCard(status) {
  const s = status && typeof status === 'object' ? status : null;
  if (!s) return null;
  const state = STATES.includes(s.state) ? s.state : 'idle';
  return {
    state,
    pendingChanges: !!s.pendingChanges,
    lastPublishedAt: typeof s.lastPublishedAt === 'string' && s.lastPublishedAt ? s.lastPublishedAt : null,
    lastContentChangeAt: typeof s.lastContentChangeAt === 'string' && s.lastContentChangeAt ? s.lastContentChangeAt : null,
    // The server keeps lastError only while failed; anything else is dropped here.
    lastError: state === 'failed' ? String(s.lastError ?? '') : '',
  };
}

/** An ISO timestamp → ms for lib/format.js ago(); null when it is missing or unreadable. */
export function publishTime(iso) {
  const t = Date.parse(String(iso ?? ''));
  return Number.isFinite(t) ? t : null;
}
