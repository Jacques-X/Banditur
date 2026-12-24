// The calendar's reactive state: the saved events, campaigns and planned posts for the active
// profile, the chosen view and day. The rules are in model.js.
// While signed in everything is on the own server (server-store.js, one profile `default`);
// signed out the view is the local store on this computer (local-store.js), unchanged.
import { app, ls, toast, go } from '../../lib/app.svelte.js';
import { maltaWall } from '../../lib/malta-time.js';
import { createCalendarStore } from './local-store.js';
import { createServerStore, loadLists, serverSave, SERVER_MARKER } from './server-store.js';
import { server } from '../../lib/server/session.svelte.js';
import { ApiError } from '../../lib/server/client.js';
import { defaultProfileId } from '../../lib/server/profiles.js';
import { KALENDARJU_SERVER, serverError } from '../../strings.js';
import { addDays, addMonths, mondayOf, monthStart, monthGrid } from './model.js';

export const store = createCalendarStore({ getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) });
const sstore = createServerStore();
export const VIEWS = [['month', 'Xahar'], ['week', 'Ġimgħa'], ['day', 'Jum'], ['list', 'Lista'], ['plan', 'Kampanji'], ['todo', 'To-do']];
const OLD_NAMES = { dayGridMonth: 'month', timeGridWeek: 'week', timeGridDay: 'day', listMonth: 'list' };

export const today = () => maltaWall().slice(0, 10);
const savedView = ls.get('banditur_cal_view', 'month');

export const cal = $state({
  events: [],
  campaigns: [],
  slots: [], // planned posts
  todos: [], // tasks tied to a post, event or campaign (or general)
  campaign: ls.get('banditur_cal_campaign', ''), // '' = everything, else only this campaign's things
  view: OLD_NAMES[savedView] || (VIEWS.some(([v]) => v === savedView) ? savedView : 'month'),
  day: today(),
  loadedFor: '', // the profile (or SERVER_MARKER) whose lists are in `events`
  loading: false, // a server read is running
  error: '',
  focus: '', // an event id to open on its page (from Home or ⌘K)
  focusSlot: '', // a planned post to open in its form (from Home)
});

/** Which lists the screen answers with: the server marker while signed in, else the profile. */
const source = () => (server.signedIn ? SERVER_MARKER : app.profileId);

/** Read the active lists: the server while signed in (empty at first — the view begins empty
 *  against the server), the local store otherwise. */
export async function load() {
  if (server.signedIn) cal.loading = true;
  try {
    const r = await loadLists(server.signedIn, sstore, store, app.profileId);
    Object.assign(cal, r, { error: '' });
  } catch (e) {
    cal.error = e.status === 401 ? KALENDARJU_SERVER.session_expired : KALENDARJU_SERVER.load_failed;
  } finally {
    cal.loading = false;
  }
}
/** The events of a profile, for screens other than Kalendarju (Home, ⌘K). While signed in the
 *  server's events are on screen (the one profile). */
export const eventsFor = (profileId) => (server.signedIn ? cal.events : store.list(profileId).events);
/** The planned posts of a profile, for Home. */
export const slotsFor = (profileId) => (server.signedIn ? cal.slots : store.list(profileId).slots);
/** The to-dos of a profile, for Home. */
export const todosForProfile = (profileId) => (server.signedIn ? cal.todos : store.list(profileId).todos);

/** An event's colour is its campaign's; no campaign, neutral grey. */
export const eventColor = (event) => campaignOf(event.campaign)?.color || '#8A8379';

/** [from, to) days the view needs (month view includes the grey days around the month). */
export function rangeFor(view, day) {
  if (view === 'month') {
    const w = monthGrid(day);
    return [w[0][0], addDays(w.at(-1)[6], 1)];
  }
  if (view === 'week') return [mondayOf(day), addDays(mondayOf(day), 7)];
  if (view === 'day') return [day, addDays(day, 1)];
  if (view === 'plan') return [mondayOf(monthStart(day)), addDays(mondayOf(monthStart(day)), 7 * 13)];
  return [monthStart(day), addMonths(day, 1)];
}
export function setView(v) {
  cal.view = v;
  ls.set('banditur_cal_view', v);
}
/** Open Kalendarju on its To-do tab (tasks tied to posts, events and campaigns). */
export function openTodo() {
  setView('todo');
  go('kalendarju');
}
/** Previous / next page of the current view. */
export function step(n) {
  const v = cal.view;
  cal.day = v === 'week' ? addDays(cal.day, 7 * n) : v === 'day' ? addDays(cal.day, n) : addMonths(cal.day, n);
}
/** Show only one campaign's events and planned posts ('' = everything). */
export function setCampaignFilter(id) {
  cal.campaign = id;
  ls.set('banditur_cal_campaign', id);
}
export const campaignOf = (id) => cal.campaigns.find((c) => c.id === id) || null;

// ── Saving ──────────────────────────────────────────────────────────────────
// A save puts the row the store answered with into the lists on screen; nothing is read back.
// While signed in the save goes to the server store in the background: on a failure that is not
// a validation refusal the server lists are reloaded and the caller toasts the Maltese sentence
// (a 401 means the session expired: sign in again). Where the screen does not hold these lists
// yet, or a change reaches other rows (a removal unlinks events and posts), the lists are read
// once again. A stale save (409) is handled by the store: it merges
// both changes, and only a field both changed comes back here as a conflict.
const LISTS = { event: 'events', campaign: 'campaigns', slot: 'slots', todo: 'todos' };
function put(kind, row) {
  if (cal.loadedFor !== source()) { load(); return; }
  const list = cal[LISTS[kind]];
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
}
function created(kind, row) {
  put(kind, row);
  return row;
}
function updated(kind, save) {
  try {
    const row = save();
    put(kind, row);
    return row;
  } catch (e) {
    if (e.current) put(kind, e.current); // on a 409 the list shows the newer version
    else if (e.status === 404) load();
    throw e;
  }
}
/** Any failure becomes a Maltese sentence (serverError; never a second formatter): an expired
 *  session says so, a conflict says the change did not land. */
function maltese(e) {
  if (e instanceof ApiError) {
    const message = e.status === 401 ? KALENDARJU_SERVER.session_expired
      : e.code === 'conflict' ? KALENDARJU_SERVER.conflict
      : serverError(e);
    return Object.assign(new Error(message), { status: e.status, code: e.code });
  }
  return e;
}
const STORE = {
  event: { create: 'create', update: 'update', remove: 'remove' },
  campaign: { create: 'createCampaign', update: 'updateCampaign', remove: 'removeCampaign' },
  slot: { create: 'createSlot', update: 'updateSlot', remove: 'removeSlot' },
  todo: { create: 'createTodo', update: 'updateTodo', remove: 'removeTodo' },
};
async function createKind(kind, input) {
  if (server.signedIn) {
    try {
      const row = await serverSave(sstore, STORE[kind].create, [defaultProfileId(), { ...input, request_id: crypto.randomUUID() }], load);
      created(kind, row);
      return row;
    } catch (e) { throw maltese(e); }
  }
  return created(kind, store[STORE[kind].create](app.profileId, { ...input, request_id: crypto.randomUUID() }));
}
/** `how.overwrite` (server only): the user was told about a clash and saved again, so theirs wins. */
async function updateKind(kind, id, patch, how) {
  if (server.signedIn) {
    try {
      const row = await serverSave(sstore, STORE[kind].update, [id, patch, how], load);
      put(kind, row);
      return row;
    } catch (e) { throw maltese(e); }
  }
  return updated(kind, () => store[STORE[kind].update](id, patch));
}
async function removeKind(kind, id) {
  if (server.signedIn) {
    try { await serverSave(sstore, STORE[kind].remove, [id], load); }
    catch (e) { throw maltese(e); }
    await load(); // the removal unlinks other rows on the server
    if (kind === 'campaign' && cal.campaign === id) setCampaignFilter('');
    return;
  }
  store[STORE[kind].remove](id);
  load();
  if (kind === 'campaign' && cal.campaign === id) setCampaignFilter('');
}
export const createEvent = (input) => createKind('event', input);
export const updateEvent = (id, patch, how) => updateKind('event', id, patch, how);
export const removeEvent = (id) => removeKind('event', id);
export const createCampaign = (input) => createKind('campaign', input);
export const updateCampaign = (id, patch, how) => updateKind('campaign', id, patch, how);
export const removeCampaign = (id) => removeKind('campaign', id);
export const createSlot = (input) => createKind('slot', input);
export const updateSlot = (id, patch, how) => updateKind('slot', id, patch, how);
export const removeSlot = (id) => removeKind('slot', id);
export const createTodo = (input) => createKind('todo', input);
export const updateTodo = (id, patch, how) => updateKind('todo', id, patch, how);
export const removeTodo = (id) => removeKind('todo', id);
