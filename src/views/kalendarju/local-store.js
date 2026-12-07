// The calendar, stored on this computer: one JSON document in the app's local storage.
// Method names and fields follow what a server endpoint would take (list / create / update
// with a revision / remove), so moving the calendar to your own server means swapping this
// module for api('/api/events', …) and nothing else. Same idea as xoghol/local-store.js.
// Events, campaigns, slots (planned posts) and to-dos (tasks tied to a post, event or campaign) are per profile. (Colour labels are gone: a campaign gives the colour.)
// Tested in local-store.test.mjs.
import { cleanEvent, cleanCampaign, cleanSlot, cleanTodo, MAX_EVENTS, MAX_CAMPAIGNS, MAX_SLOTS, MAX_TODOS } from '../../../shared/event-rules.js';

export { MAX_EVENTS };
export const STORAGE_KEY = 'banditur_calendar';

const fail = (status, message) => Object.assign(new Error(message), { status });
const clone = (x) => JSON.parse(JSON.stringify(x));

export function createCalendarStore(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  // The document is parsed once per distinct stored text: a screen that asks for the list after every save no
  // longer parses it again. `last` is dropped whenever a write fails, so a half-applied change never outlives it.
  let last = null; // { raw, db }
  function read() {
    let raw = null;
    try { raw = storage.getItem(STORAGE_KEY); } catch { /* unreadable: start empty */ }
    if (last && last.raw === raw) return last.db;
    let db = { version: 1, events: [], campaigns: [], slots: [], todos: [] };
    try {
      const d = JSON.parse(raw || 'null');
      if (d && Array.isArray(d.events))
        db = {
          version: 1, events: d.events,
          campaigns: Array.isArray(d.campaigns) ? d.campaigns : [], slots: Array.isArray(d.slots) ? d.slots : [], todos: Array.isArray(d.todos) ? d.todos : [],
        };
    } catch { /* unreadable: start empty rather than crash */ }
    last = { raw, db };
    return db;
  }
  function write(db) {
    try {
      const raw = JSON.stringify(db);
      storage.setItem(STORAGE_KEY, raw);
      last = { raw, db };
    } catch {
      last = null;
      throw fail(507, 'Ma stajtx nissejvja l-kalendarju fuq dan il-kompjuter (spazju jew permess).');
    }
  }

  const KINDS = {
    campaigns: { clean: (b) => { const r = cleanCampaign(b); return { item: r.campaign, error: r.error }; }, max: MAX_CAMPAIGNS, many: 'kampanji', gone: 'Il-kampanja tneħħiet.' },
    slots: { clean: (b) => { const r = cleanSlot(b); return { item: r.slot, error: r.error }; }, max: MAX_SLOTS, many: 'posts ippjanati', gone: 'Il-post ippjanat tneħħa.' },
    todos: { clean: (b) => { const r = cleanTodo(b); return { item: r.todo, error: r.error }; }, max: MAX_TODOS, many: 'kompiti', gone: 'Il-kompitu tneħħa.' },
  };
  function add(kind, profileId, body) {
    const K = KINDS[kind], db = read(), list = db[kind];
    if (body.request_id) {
      const same = list.find((x) => x.request_id === body.request_id && x.profile_id === profileId);
      if (same) return clone(same);
    }
    const { item, error } = K.clean(body);
    if (error) throw fail(400, error);
    if (list.length >= K.max) throw fail(400, `Massimu ${K.max} ${K.many}.`);
    const row = { id: body.id || newId(), profile_id: profileId, request_id: body.request_id || null, revision: 0, created_at: now(), updated_at: now(), ...item };
    list.push(row);
    write(db);
    return clone(row);
  }
  function change(kind, id, patch) {
    const K = KINDS[kind], db = read(), list = db[kind];
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw fail(404, K.gone);
    const cur = list[i];
    if (patch.revision !== undefined && patch.revision !== cur.revision) throw Object.assign(fail(409, 'Inbidel x’imkien ieħor.'), { current: clone(cur) });
    const { item, error } = K.clean({ ...cur, ...patch });
    if (error) throw fail(400, error);
    const row = { ...cur, ...item, revision: cur.revision + 1, updated_at: now() };
    list[i] = row;
    write(db);
    return clone(row);
  }

  return {
    list(profileId) {
      const db = read();
      const mine = (x) => x.profile_id === profileId;
      return { events: clone(db.events.filter(mine)), campaigns: clone(db.campaigns.filter(mine)), slots: clone(db.slots.filter(mine)), todos: clone(db.todos.filter(mine)) };
    },
    get(id) {
      const e = read().events.find((x) => x.id === id);
      return e ? clone(e) : null;
    },
    /** body: the event fields (title, start, end, allDay, label, location, description, repeat) + optional request_id */
    create(profileId, body) {
      const db = read();
      if (body.request_id) {
        const same = db.events.find((e) => e.request_id === body.request_id && e.profile_id === profileId);
        if (same) return clone(same);
      }
      const { event, error } = cleanEvent(body);
      if (error) throw fail(400, error);
      if (db.events.length >= MAX_EVENTS) throw fail(400, `Massimu ${MAX_EVENTS} avvenimenti.`);
      const row = { id: newId(), profile_id: profileId, request_id: body.request_id || null, tz: 'Europe/Malta', revision: 0, created_at: now(), updated_at: now(), ...event };
      db.events.push(row);
      write(db);
      return clone(row);
    },
    /** patch: any event fields; `revision`, when given, must match (else 409 with `current`). */
    update(id, patch) {
      const db = read();
      const i = db.events.findIndex((e) => e.id === id);
      if (i < 0) throw fail(404, 'L-avveniment tneħħa.');
      const cur = db.events[i];
      if (patch.revision !== undefined && patch.revision !== cur.revision) throw Object.assign(fail(409, 'L-avveniment inbidel x’imkien ieħor.'), { current: clone(cur) });
      const { event, error } = cleanEvent({ ...cur, ...patch });
      if (error) throw fail(400, error);
      const row = { ...cur, ...event, revision: cur.revision + 1, updated_at: now() };
      db.events[i] = row;
      write(db);
      return clone(row);
    },
    /** Deleting twice is fine. Slots planned for the event lose the link. */
    remove(id) {
      const db = read();
      const left = db.events.filter((e) => e.id !== id);
      if (left.length !== db.events.length) write({ ...db, events: left, slots: db.slots.map((x) => (x.event === id ? { ...x, event: '' } : x)), todos: db.todos.map((x) => (x.event === id ? { ...x, event: '' } : x)) });
      return { ok: true };
    },
    // Campaigns and slots: same create / update-with-revision / remove as events.
    createCampaign: (profileId, body) => add('campaigns', profileId, body),
    updateCampaign: (id, patch) => change('campaigns', id, patch),
    /** Events and slots of the campaign stay, without the link. */
    removeCampaign(id) {
      const db = read();
      if (!db.campaigns.some((c) => c.id === id)) return { ok: true };
      const unlink = (x) => (x.campaign === id ? { ...x, campaign: '' } : x);
      write({ ...db, campaigns: db.campaigns.filter((c) => c.id !== id), events: db.events.map(unlink), slots: db.slots.map(unlink), todos: db.todos.map(unlink) });
      return { ok: true };
    },
    createSlot: (profileId, body) => add('slots', profileId, body),
    updateSlot: (id, patch) => change('slots', id, patch),
    removeSlot(id) {
      const db = read();
      const left = db.slots.filter((x) => x.id !== id);
      if (left.length !== db.slots.length) write({ ...db, slots: left, todos: db.todos.map((x) => (x.slot === id ? { ...x, slot: '' } : x)) });
      return { ok: true };
    },
    // To-dos: same create / update-with-revision / remove. A task whose post, event or campaign is deleted stays, as a general task.
    createTodo: (profileId, body) => add('todos', profileId, body),
    updateTodo: (id, patch) => change('todos', id, patch),
    removeTodo(id) {
      const db = read();
      const left = db.todos.filter((x) => x.id !== id);
      if (left.length !== db.todos.length) write({ ...db, todos: left });
      return { ok: true };
    },
  };
}
