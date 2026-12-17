// The calendar on the own server: the same surface as local-store.js, but async and talking to
// /v1/admin/calendar/* through lib/server/client.js. One profile while signed in (`default`);
// requests never name a profile (the server answers `default` when it is absent).
//
// Mapping (local row shape ↔ server DTO; tested in server-store.test.mjs):
//  events  ↔ /events   start/end wall strings ↔ startDate/endDate + startTime/endTime (all-day end
//                          is exclusive locally, inclusive on the server); allDay ↔ allDay;
//                          repeat ↔ recurrence. The body always carries status 'confirmed' (the app
//                          keeps no status); color and exceptions have no local field, so they are
//                          left out of the body and dropped on read, with poster (the server has
//                          none). Cancelled events are left out of the list.
//  campaigns ↔ /campaigns  from/to ↔ startDate/endDate, notes ↔ description, goal/target have no
//                          server field (they read as '' / 0 while signed in). Cancelled campaigns
//                          are left out of the list.
//  slots   ↔ /posts   day/time ↔ scheduledDate/scheduledTime, caption ↔ body, campaign/event ↔
//                          campaignId/eventId, status done ↔ posted (scheduled ↔ ready on write).
//                          Not expressible: owner, due, category, notes, media_url/media_name,
//                          post_id, and platforms beyond the first (a server post has one channel).
//                          Posts without a scheduledDate are left out of the list (a slot needs a day).
//  todos   ↔ /todos    due ↔ dueDate, notes ↔ notes, done ↔ done, campaign/event ↔ campaignId/
//                          eventId; priority goes as 'normal' (the app keeps none) and doneAt is
//                          never sent (the server sets it). Not expressible: the slot link and owner
//                          (a task for a post stays general while signed in); priority and doneAt are
//                          ignored on read.
//
// Saves are validated first with the shared rules (cleanEvent / cleanCampaign / cleanSlot /
// cleanTodo), so a bad body answers the same Maltese 400 as the local store. A PATCH carries the
// revision; a stale one answers 409 — the store reloads that kind's list and retries once with the
// fresh revision (a second 409 is thrown, the caller reloads and toasts). A patch without a
// revision (a drag) first reads the row, so a drag always lands.
import { request as apiRequest } from '../../lib/server/client.js';
import { DEFAULT_PROFILE_ID } from '../../lib/server/profiles.js';
import { cleanEvent, cleanCampaign, cleanSlot, cleanTodo } from '../../../shared/event-rules.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const PATHS = { event: '/v1/admin/calendar/events', campaign: '/v1/admin/calendar/campaigns', slot: '/v1/admin/calendar/posts', todo: '/v1/admin/calendar/todos' };
const LIST_KEY = { event: 'events', campaign: 'campaigns', slot: 'posts', todo: 'todos' };
const GONE = { event: 'L-avveniment tneħħa.', campaign: 'Il-kampanja tneħħiet.', slot: 'Il-post ippjanat tneħħa.', todo: 'Il-kompitu tneħħa.' };
const PAGE = 200; // the server's largest page

// ── local row ↔ server body / DTO ─────────────────────────────────────────────
const dayBefore = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const addDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const wall = (start, minutes) => {
  const t = Date.parse(`${start}:00Z`) + minutes * 60000;
  return new Date(t).toISOString().slice(0, 16);
};
// The server refuses an end before the start, so a mapped day is never earlier than the start day.
const notBefore = (day, start) => (day < start ? start : day);
const EVENT_STATUS = ['confirmed', 'tentative', 'cancelled'];
const TODO_PRIORITY = ['low', 'normal', 'high'];

export const CHANNEL_OF = { fb: 'facebook', ig: 'instagram', tt: 'tiktok', web: 'website' };
export const CHANNEL_FROM = { facebook: 'fb', instagram: 'ig', tiktok: 'tt', website: 'web' }; // youtube/x/other have no local platform

export function eventToServer(row) {
  const allDay = !!row.allDay;
  const out = {
    title: String(row.title ?? '').trim(),
    description: String(row.description ?? '').trim(),
    location: String(row.location ?? '').trim(),
    allDay,
    startDate: String(row.start ?? '').slice(0, 10),
    // The app keeps no status: every event goes as confirmed (tentative/cancelled are read-only).
    status: 'confirmed',
  };
  if (allDay) out.endDate = notBefore(dayBefore(String(row.end ?? out.startDate)), out.startDate); // local end is exclusive
  else {
    out.startTime = String(row.start ?? '').slice(11, 16);
    out.endDate = notBefore(String(row.end ?? out.startDate).slice(0, 10), out.startDate);
    out.endTime = String(row.end ?? '').slice(11, 16);
  }
  if (row.campaign) out.campaignId = row.campaign;
  if (row.repeat) {
    const r = { freq: row.repeat.freq, interval: row.repeat.interval || 1 };
    if (row.repeat.until) r.until = row.repeat.until;
    out.recurrence = r;
  } else out.recurrence = null;
  return out; // color, poster and exceptions have no local field, so they stay out of the body
}

/** Server DTO → local row. Times missing on the server get a defensive shape (30-minute block,
 *  or the last day at midnight when it spans days); an untimed "timed" event reads as all-day. */
export function eventFromServer(dto) {
  const allDay = dto.allDay || !dto.startTime;
  const start = allDay ? dto.startDate : `${dto.startDate}T${dto.startTime}`;
  let end;
  if (allDay) end = addDay(dto.endDate ?? dto.startDate);
  else if (dto.endTime) end = `${dto.endDate ?? dto.startDate}T${dto.endTime}`;
  else if (dto.endDate && dto.endDate > dto.startDate) end = `${dto.endDate}T00:00`;
  else end = wall(start, 30);
  const r = dto.recurrence;
  return {
    id: dto.id, profile_id: 'default', request_id: null, tz: 'Europe/Malta',
    revision: dto.revision, created_at: dto.createdAt, updated_at: dto.updatedAt,
    title: dto.title, allDay, start, end,
    location: dto.location ?? '', description: dto.description ?? '',
    repeat: r ? { freq: r.freq, interval: r.interval ?? 1, until: r.until ?? null } : null,
    poster: null, // the server has no poster field
    campaign: dto.campaignId ?? '',
  };
}

export function campaignToServer(row) {
  const out = { name: String(row.name ?? '').trim(), description: String(row.notes ?? '').trim(), startDate: row.from, endDate: row.to };
  if (row.color) out.color = row.color;
  return out; // goal and target have no server field
}
export function campaignFromServer(dto) {
  return {
    id: dto.id, profile_id: 'default', request_id: null,
    revision: dto.revision, created_at: dto.createdAt, updated_at: dto.updatedAt,
    name: dto.name, color: dto.color ?? '#830026', from: dto.startDate, to: dto.endDate ?? dto.startDate,
    goal: '', target: 0, notes: dto.description ?? '',
  };
}

export function slotToServer(row) {
  const out = {
    title: String(row.title ?? '').trim(),
    body: String(row.caption ?? '').trim(),
    channel: CHANNEL_OF[(row.platforms || [])[0]] || 'other', // a server post has one channel
    scheduledDate: row.day,
    campaignId: row.campaign || null,
    eventId: row.event || null,
  };
  if (row.time) out.scheduledTime = row.time;
  else out.scheduledTime = null;
  // scheduled (handed to the scheduler) has no server status: it goes as ready.
  out.status = row.status === 'done' ? 'posted' : row.status === 'scheduled' ? 'ready' : row.status || 'idea';
  return out; // notes, owner, due, category, media and post_id have no server field
}
export function slotFromServer(dto) {
  const status = dto.status === 'posted' ? 'done' : dto.status;
  return {
    id: dto.id, profile_id: 'default', request_id: null,
    revision: dto.revision, created_at: dto.createdAt, updated_at: dto.updatedAt,
    title: dto.title, day: dto.scheduledDate, time: dto.scheduledTime ?? '',
    platforms: CHANNEL_FROM[dto.channel] ? [CHANNEL_FROM[dto.channel]] : [],
    status, campaign: dto.campaignId ?? '', event: dto.eventId ?? '',
    notes: '', owner: '', due: '', category: '',
    caption: dto.body ?? '', media_url: '', media_name: '', post_id: '',
  };
}

export function todoToServer(row) {
  const out = { title: String(row.title ?? '').trim(), notes: String(row.notes ?? '').trim(), done: row.done === true };
  out.dueDate = row.due || null;
  if (row.campaign) out.campaignId = row.campaign;
  if (row.event) out.eventId = row.event; // the slot link has no server field
  return out;
}
export function todoFromServer(dto) {
  // A server to-do can name both an event and a campaign; a local task keeps one link (the event wins).
  return {
    id: dto.id, profile_id: 'default', request_id: null,
    revision: dto.revision, created_at: dto.createdAt, updated_at: dto.updatedAt,
    title: dto.title, done: dto.done, due: dto.dueDate ?? '',
    slot: '', event: dto.eventId ?? '', campaign: dto.eventId ? '' : (dto.campaignId ?? ''),
    owner: '', notes: dto.notes ?? '',
  };
}

/** The marker `cal.loadedFor` carries while the lists came from the server. */
export const SERVER_MARKER = 'server';

/** The lists the Kalendarju view reads: the server store while signed in (the one profile,
 *  mapped rows), the local store when signed out (unchanged, per profile — no server request). */
export async function loadLists(signedIn, serverStore, localStore, profileId) {
  if (!signedIn) {
    const r = localStore.list(profileId);
    return { events: r.events, campaigns: r.campaigns, slots: r.slots, todos: r.todos, loadedFor: profileId };
  }
  const r = await serverStore.list(DEFAULT_PROFILE_ID);
  return { ...r, loadedFor: SERVER_MARKER };
}

/** A save in the background: the store method runs; when it fails and the failure is not a
 *  validation refusal (400), the server list is reloaded so the screen shows what the server
 *  holds, and the error is thrown for the caller's Maltese toast. */
export async function serverSave(store, method, args, reload) {
  try {
    return await store[method](...args);
  } catch (e) {
    if (e.status !== 400) await Promise.resolve(reload()).catch(() => {});
    throw e;
  }
}

const CLEAN = { event: cleanEvent, campaign: cleanCampaign, slot: cleanSlot, todo: cleanTodo };
// each cleaner answers under its own key: { event } / { campaign } / { slot } / { todo }
const CLEAN_KEY = { event: 'event', campaign: 'campaign', slot: 'slot', todo: 'todo' };
const FROM = { event: eventFromServer, campaign: campaignFromServer, slot: slotFromServer, todo: todoFromServer };
const TO = { event: eventToServer, campaign: campaignToServer, slot: slotToServer, todo: todoToServer };

export function createServerStore({ request = apiRequest, uuid = () => crypto.randomUUID() } = {}) {
  /** Every row of one kind, paging until `total`. */
  async function all(kind, query = {}) {
    const out = [];
    let offset = 0;
    for (;;) {
      const res = await request('GET', PATHS[kind], { query: { ...query, limit: PAGE, offset } });
      const rows = res?.[LIST_KEY[kind]] ?? [];
      out.push(...rows);
      if (!rows.length || out.length >= (res?.total ?? out.length)) break;
      offset += rows.length;
    }
    return out;
  }
  /** The list of one kind, mapped to local rows, with the rows the server has that a local row
   *  cannot express left out (cancelled events/campaigns, posts without a day). */
  async function listKind(kind) {
    const dtos = await all(kind);
    return dtos
      .filter((d) => !(kind === 'event' || kind === 'campaign' ? d.status === 'cancelled' : kind === 'slot' && !d.scheduledDate))
      .map(FROM[kind]);
  }

  async function create(kind, body) {
    const res = CLEAN[kind](body);
    const item = res[CLEAN_KEY[kind]];
    if (res.error) throw fail(400, res.error);
    // The server wants a uuid as the Idempotency-Key; a request_id that is one is used as it is.
    const key = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.request_id) ? body.request_id : uuid();
    const dto = await request('POST', PATHS[kind], { body: TO[kind](item), idempotencyKey: key });
    return FROM[kind](dto);
  }

  /** patch: the row's fields with the change on top (the caller merges, like the local store
   *  does), plus `revision` when it was read. Without a revision the row is read first, so a
   *  drag always lands; a stale revision answers 409 — reload this kind and retry once. */
  async function update(kind, id, patch) {
    const cur = await get(kind, id);
    const merged = { ...cur, ...patch };
    const revision = patch.revision ?? cur.revision;
    const send = (rev) => request('PATCH', `${PATHS[kind]}/${id}`, { body: { ...TO[kind](merged), revision: rev } });
    try {
      return FROM[kind](await send(revision));
    } catch (e) {
      if (e.status !== 409) throw e;
      const fresh = (await listKind(kind)).find((x) => x.id === id); // reload, retry once
      if (!fresh) throw fail(404, GONE[kind]);
      return FROM[kind](await send(fresh.revision));
    }
  }

  async function get(kind, id) {
    try {
      return FROM[kind](await request('GET', `${PATHS[kind]}/${id}`));
    } catch (e) {
      if (e.status === 404) throw fail(404, GONE[kind]);
      throw e;
    }
  }

  /** Deleting twice is fine (as locally): a 404 is not an error here. */
  async function remove(kind, id) {
    try {
      await request('DELETE', `${PATHS[kind]}/${id}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    return { ok: true };
  }

  return {
    /** profileId is accepted for the local store's surface; the server has one profile, so it
     *  is never sent. Returns { events, campaigns, slots, todos } in local row shape. */
    async list(profileId) { void profileId;
      const [events, campaigns, slots, todos] = await Promise.all(['event', 'campaign', 'slot', 'todo'].map(listKind));
      return { events, campaigns, slots, todos };
    },
    get(id) { return get('event', id); },
    create(profileId, body) { return create('event', body); },
    update(id, patch) { return update('event', id, patch); },
    remove(id) { return remove('event', id); },
    createCampaign: (profileId, body) => create('campaign', body),
    updateCampaign: (id, patch) => update('campaign', id, patch),
    removeCampaign: (id) => remove('campaign', id),
    createSlot: (profileId, body) => create('slot', body),
    updateSlot: (id, patch) => update('slot', id, patch),
    removeSlot: (id) => remove('slot', id),
    createTodo: (profileId, body) => create('todo', body),
    updateTodo: (id, patch) => update('todo', id, patch),
    removeTodo: (id) => remove('todo', id),
  };
}
