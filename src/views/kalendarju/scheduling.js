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
