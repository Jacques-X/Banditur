// Brand guide sync with the server (2026-12-08): pure rules, tested in sync.test.mjs. The guide is made in Banditur
// and published ("Ippubblika għal kulħadd"); everyone else's copy just updates. A local record per profile says which
// server revision this computer last pulled or pushed and what the guide looked like then, so "unpublished local
// edits" can be told from "nothing changed here".

export const syncKey = (profileId) => `banditur_brand_sync:${profileId}`;

/** The stored record → { revision, hash } or null. */
export function readSync(raw) {
  try {
    const r = JSON.parse(raw || 'null');
    return r && Number.isInteger(r.revision) && r.revision >= 0 && typeof r.hash === 'string' ? { revision: r.revision, hash: r.hash } : null;
  } catch { return null; }
}
export const makeSync = (revision, guide) => JSON.stringify({ revision, hash: JSON.stringify(guide) });

/**
 * What to do when the server's guide (`serverRevision`) is known.
 *  'none' — the server has nothing newer · 'pull' — newer and this computer has no unpublished edits: just update
 *  'ask'  — newer, but this computer's guide differs from the last synced one: let the person choose
 * `local` and `blank` are guides (blank = the empty guide, the starting point before the first sync).
 */
export function pullDecision(sync, serverRevision, local, blank) {
  if (!Number.isInteger(serverRevision)) return 'none';
  if (sync && serverRevision <= sync.revision) return 'none';
  const base = sync ? sync.hash : JSON.stringify(blank);
  return JSON.stringify(local) === base ? 'pull' : 'ask';
}

/** Has this computer edits the server has not seen? (Shows "Ippubblika" as the main action.) */
export function hasUnpublished(sync, local, blank) {
  return JSON.stringify(local) !== (sync ? sync.hash : JSON.stringify(blank));
}
