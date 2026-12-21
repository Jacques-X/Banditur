// Getting a planned post ready for the scheduler. The scheduler needs the own server (planned 3.0);
// until then the app only says whether a post is ready (queued) and shows what it would send.
// Pure; tested in scheduling.test.mjs. When the server exists, `submitSchedule` is the one function
// to replace; the rest of the frontend already speaks in these shapes.
import { formatOf } from './campaigns.js';

/** The hour a post without a time goes out. */
export const DEFAULT_POST_TIME = '07:30';

/** What is still missing before a post can be scheduled: ['caption', 'file', 'platform'] (empty = ready). */
export function missingForSchedule(slot) {
  const out = [];
  if (!String(slot.caption || '').trim()) out.push('caption');
  if (!String(slot.media_url || '').trim()) out.push('file');
  if (!(slot.platforms || []).length) out.push('platform');
  return out;
}
export const isScheduleReady = (slot) => missingForSchedule(slot).length === 0;
/**
 * Queued for scheduling: every field is filled (caption, file, platform; a post always has a day)
 * and it is not yet Skedat or Ippubblikat. There is no switch: filling the fields is the trigger.
 * With no server nothing is sent, so the post only shows as queued.
 */
export const isQueued = (slot) => isScheduleReady(slot) && slot.status !== 'scheduled' && slot.status !== 'done';
export const MISSING_NAMES = { caption: 'caption', file: 'fajl', platform: 'pjattaforma' };

/**
 * The request the server would get for a ready post, or null when something is missing:
 * { slotId, when ('YYYY-MM-DDTHH:mm', Malta wall-clock), platforms, caption, media: { url, name, kind } }.
 */
export function scheduleRequest(slot, defaultTime = DEFAULT_POST_TIME) {
  if (!isScheduleReady(slot)) return null;
  return {
    slotId: slot.id || '',
    when: `${slot.day}T${slot.time || defaultTime}`,
    platforms: [...slot.platforms],
    caption: String(slot.caption).trim(),
    media: { url: slot.media_url, name: slot.media_name || '', kind: formatOf(slot.category) === 'video' ? 'video' : 'image' },
  };
}

/** Publish right now: the schedule request with `when: 'now'`, or null when something is missing. */
export function postNowRequest(slot) {
  const r = scheduleRequest(slot);
  return r && { ...r, when: 'now' };
}

/** No server yet: nothing is sent. Replace with the real call when the own server exists. */
export const SERVER_READY = false;
export async function submitSchedule() {
  throw new Error('L-iskedar jeħtieġ is-server tagħna (għadu mhux hawn).');
}

// ── Poste issa through the own server's social accounts (Settings → Server → Kontijiet soċjali) ──

/** The slot's channel code → the server's account platform. The website has no social account. */
export const SOCIAL_OF = { fb: 'facebook', ig: 'instagram', tt: 'tiktok' };

/** Share pages are not media files: Facebook, Instagram and TikTok cannot download from them. */
const SHARE_HOSTS = /(^|\.)(drive\.google\.com|docs\.google\.com|dropbox\.com|wetransfer\.com|we\.tl|onedrive\.live\.com|1drv\.ms|sharepoint\.com)$/i;

/** Can the platforms fetch this address as a picture or video? Needs a public https address that is not a file-sharing page. */
export function isDirectMediaUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && !SHARE_HOSTS.test(u.hostname);
  } catch { return false; }
}

/**
 * Which linked accounts can take this post: `{ fb: [account…], ig: […], tt: […] }` for the platforms the slot names
 * (the website is skipped), from `listAccounts()`'s `{ shared, mine }`. A platform with no account has an empty list.
 */
export function accountsForSlot(slot, { shared = [], mine = [] } = {}) {
  const all = [...shared, ...mine];
  const out = {};
  for (const code of slot.platforms || []) {
    const platform = SOCIAL_OF[code];
    if (platform) out[code] = all.filter((a) => a.platform === platform && !a.needsReauth);
  }
  return out;
}

/** What goes to the server for one account, or null when the post cannot be sent (no caption/file, or a file the platforms cannot fetch). */
export function socialPostBody(slot, accountId) {
  const r = scheduleRequest(slot);
  if (!r || !isDirectMediaUrl(r.media.url)) return null;
  return { accountId, text: r.caption, mediaUrl: r.media.url, mediaKind: r.media.kind };
}

/**
 * Posts to each account in turn (one failing does not stop the rest). `request` is lib/server/client.js's.
 * → [{ accountId, ok: true, url, sentToDrafts } | { accountId, ok: false, error: ApiError }]
 */
export async function postToAccounts(request, slot, accountIds) {
  const out = [];
  for (const accountId of accountIds) {
    const body = socialPostBody(slot, accountId);
    if (!body) { out.push({ accountId, ok: false, error: new Error('no media') }); continue; }
    try {
      const r = await request('POST', '/v1/admin/social/posts', { body });
      out.push({ accountId, ok: true, url: typeof r?.url === 'string' ? r.url : null, sentToDrafts: r?.sentToDrafts === true });
    } catch (error) {
      out.push({ accountId, ok: false, error });
    }
  }
  return out;
}
