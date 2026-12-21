// The calendar's reactive state: the saved events, campaigns and planned posts for the active profile, the chosen
// view and day. The rules are in model.js. Everything is kept on this computer (local-store.js).
import { app, ls, toast, go } from '../../lib/app.svelte.js';
import { maltaWall } from '../../lib/malta-time.js';
import { createCalendarStore } from './local-store.js';
import { addDays, addMonths, mondayOf, monthStart, monthGrid } from './model.js';

export const store = createCalendarStore({ getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) });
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
  loadedFor: '', // the profile whose events are in `events`
  error: '',
  focus: '', // an event id to open on its page (from Home or ⌘K)
  focusSlot: '', // a planned post to open in its form (from Home)
});

/** Read the active profile's events, campaigns and planned posts. */
export function load() {
  const profileId = app.profileId;
  const r = store.list(profileId);
  Object.assign(cal, { events: r.events, campaigns: r.campaigns, slots: r.slots, todos: r.todos, loadedFor: profileId, error: '' });
  return Promise.resolve();
}
/** The events of a profile, for screens other than Kalendarju (Home, ⌘K). */
export const eventsFor = (profileId) => store.list(profileId).events;
/** The planned posts of a profile, for Home. */
export const slotsFor = (profileId) => store.list(profileId).slots;
/** The to-dos of a profile, for Home. */
export const todosForProfile = (profileId) => store.list(profileId).todos;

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
// A save puts the row the store answered with into the lists on screen; nothing is read back. Where the screen
// does not hold this profile's lists yet, or a change reaches other rows (a removal unlinks events and posts),
// the lists are read once again. A refused save (409) shows the newer row the store sent along.
const LISTS = { event: 'events', campaign: 'campaigns', slot: 'slots', todo: 'todos' };
function put(kind, row) {
  if (cal.loadedFor !== app.profileId) { load(); return; }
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
const STORE = {
  event: { create: 'create', update: 'update', remove: 'remove' },
  campaign: { create: 'createCampaign', update: 'updateCampaign', remove: 'removeCampaign' },
  slot: { create: 'createSlot', update: 'updateSlot', remove: 'removeSlot' },
  todo: { create: 'createTodo', update: 'updateTodo', remove: 'removeTodo' },
};
const createKind = (kind, input) => created(kind, store[STORE[kind].create](app.profileId, { ...input, request_id: crypto.randomUUID() }));
const updateKind = (kind, id, patch) => updated(kind, () => store[STORE[kind].update](id, patch));
function removeKind(kind, id) {
  store[STORE[kind].remove](id);
  load();
  if (kind === 'campaign' && cal.campaign === id) setCampaignFilter('');
}
export const createEvent = (input) => createKind('event', input);
export const updateEvent = (id, patch) => updateKind('event', id, patch);
export const removeEvent = (id) => removeKind('event', id);
export const createCampaign = (input) => createKind('campaign', input);
export const updateCampaign = (id, patch) => updateKind('campaign', id, patch);
export const removeCampaign = (id) => removeKind('campaign', id);
export const createSlot = (input) => createKind('slot', input);
export const updateSlot = (id, patch) => updateKind('slot', id, patch);
export const removeSlot = (id) => removeKind('slot', id);
export const createTodo = (input) => createKind('todo', input);
export const updateTodo = (id, patch) => updateKind('todo', id, patch);
export const removeTodo = (id) => removeKind('todo', id);
