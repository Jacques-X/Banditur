// Social accounts on the server (Settings → Server → Kontijiet soċjali): the Facebook, Instagram and TikTok
// accounts Banditur may post to. The server does the platform sign-in and keeps every token; the app only
// asks for a link, opens the returned address in the browser and polls until the server says it is done
// (spec 2.7). Pure and injectable (`request` is lib/server/client.js's), tested in social.test.mjs.

export const PROVIDERS = ['meta', 'tiktok'];
const PLATFORMS = ['facebook', 'instagram', 'tiktok'];
const LINK_STATES = ['pending', 'choose', 'done', 'failed'];

/** How often the app asks whether the person has finished signing in, and how long it keeps asking (the server's attempt lives 15 minutes). */
export const POLL_MS = 2000;
export const POLL_MAX_MS = 15 * 60 * 1000;

/** One account from the server → what the screen shows; null for a damaged row. */
export function accountRow(a) {
  const x = a && typeof a === 'object' ? a : null;
  if (!x || typeof x.id !== 'string' || !PLATFORMS.includes(x.platform)) return null;
  return {
    id: x.id,
    platform: x.platform,
    name: String(x.name ?? ''),
    handle: String(x.handle ?? ''),
    shared: x.scope === 'shared',
    needsReauth: x.status === 'needs_reauth',
    canRemove: x.canRemove === true,
    linkedBy: typeof x.linkedBy?.displayName === 'string' ? x.linkedBy.displayName : '',
  };
}

/** The list answer → `{ shared, mine }`, each in the server's order. */
export function splitAccounts(resp) {
  const rows = (Array.isArray(resp?.accounts) ? resp.accounts : []).map(accountRow).filter(Boolean);
  return { shared: rows.filter((r) => r.shared), mine: rows.filter((r) => !r.shared) };
}

/** A link attempt's answer → what the card shows; null when damaged. `step` is the one thing the screen reacts to. */
export function linkView(resp) {
  const x = resp && typeof resp === 'object' ? resp : null;
  if (!x || typeof x.linkId !== 'string' || !LINK_STATES.includes(x.state)) return null;
  const pages = (Array.isArray(x.pages) ? x.pages : [])
    .filter((p) => p && typeof p.id === 'string')
    .map((p) => ({ id: p.id, name: String(p.name ?? p.id), instagram: typeof p.instagram?.username === 'string' ? p.instagram.username : null }));
  return {
    linkId: x.linkId,
    step: x.state,
    pages,
    accounts: (Array.isArray(x.accounts) ? x.accounts : []).map(accountRow).filter(Boolean),
    error: typeof x.error === 'string' ? x.error : '',
  };
}

export async function listAccounts(request) {
  return splitAccounts(await request('GET', '/v1/admin/social/accounts'));
}

/** Starts linking `provider` ('meta' = Facebook pages and their Instagram, or 'tiktok'). → { linkId, url }. Personal: the app never links shared accounts (that is the admin website's job). */
export async function startLink(request, provider) {
  if (!PROVIDERS.includes(provider)) throw new Error('unknown provider');
  const r = await request('POST', '/v1/admin/social/link', { body: { provider, shared: false } });
  if (typeof r?.linkId !== 'string' || typeof r?.url !== 'string') throw new Error('bad link answer');
  // Only https addresses are opened in the browser.
  if (!/^https:\/\//i.test(r.url)) throw new Error('bad link address');
  return { linkId: r.linkId, url: r.url };
}

export async function readLink(request, linkId) {
  return linkView(await request('GET', `/v1/admin/social/link/${encodeURIComponent(linkId)}`));
}

export async function chooseLink(request, linkId, pageIds) {
  return linkView(await request('POST', `/v1/admin/social/link/${encodeURIComponent(linkId)}/choose`, { body: { pageIds } }));
}

export async function removeAccount(request, id) {
  await request('DELETE', `/v1/admin/social/accounts/${encodeURIComponent(id)}`);
}

/**
 * Asks about the link every `POLL_MS` until it leaves `pending` (or `cancelled()` says stop, or `POLL_MAX_MS` passes).
 * → the last view, or null when it was cancelled or timed out. A failed read is retried; three in a row end the wait with the error.
 */
export async function waitForLink(request, linkId, { cancelled = () => false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const until = now() + POLL_MAX_MS;
  let failures = 0;
  while (!cancelled() && now() < until) {
    try {
      const v = await readLink(request, linkId);
      failures = 0;
      if (v && v.step !== 'pending') return v;
    } catch (e) {
      if (++failures >= 3 || e?.status === 404 || e?.status === 410) throw e;
    }
    await sleep(POLL_MS);
  }
  return null;
}

/** The Meta pages the steps point to (the https addresses are fixed here, never read from the server). */
export const META_LINKS = {
  apps: 'https://developers.facebook.com/apps/',
  explorer: 'https://developers.facebook.com/tools/explorer/',
  debugger: 'https://developers.facebook.com/tools/debug/accesstoken/',
};

/** A step's text → parts: `{ text }` or `{ link: key }` for {apps}, {explorer}, {debugger}. */
export function stepParts(text) {
  return String(text).split(/(\{(?:apps|explorer|debugger)\})/).filter(Boolean).map((p) => {
    const m = /^\{(apps|explorer|debugger)\}$/.exec(p);
    return m ? { link: m[1] } : { text: p };
  });
}

/** The pasted-token form → `{}` when fine, else which fields are wrong (`pageId`, `instagramId`, `token`). */
export function validatePaste({ pageId = '', instagramId = '', token = '' } = {}) {
  const bad = {};
  if (!/^\d{5,25}$/.test(String(pageId).trim())) bad.pageId = true;
  if (String(instagramId).trim() && !/^\d{5,25}$/.test(String(instagramId).trim())) bad.instagramId = true;
  if (String(token).trim().length < 20) bad.token = true;
  return bad;
}

/** Adds a Facebook page (and its Instagram) the person owns, with a pasted token. The server checks it with Meta, keeps it encrypted and never returns it. → the added accounts. */
export async function pasteAccount(request, { pageId, instagramId, token }) {
  const body = { provider: 'meta', pageId: String(pageId).trim(), token: String(token).trim(), shared: false };
  if (String(instagramId ?? '').trim()) body.instagramId = String(instagramId).trim();
  const r = await request('POST', '/v1/admin/social/accounts/paste', { body });
  return (Array.isArray(r?.accounts) ? r.accounts : []).map(accountRow).filter(Boolean);
}
