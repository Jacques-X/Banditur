// server-store.test.mjs: the local↔server mapping, the list (paging + what the server holds
// that a local row cannot express), create validation and the idempotency key, the revision
// rules (a stale save keeps both people's changes, or is refused), and the signed-out fallback.
// Mocked requests; no real server.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createServerStore, loadLists, serverSave, SERVER_MARKER,
  eventToServer, eventFromServer, campaignToServer, campaignFromServer,
  slotToServer, slotFromServer, todoToServer, todoFromServer,
} from './server-store.js';

const NOW = '2026-12-15T09:00:00.000Z';

// ── mapping ───────────────────────────────────────────────────────────────────
test('an event maps both ways: wall strings ↔ server dates and times', () => {
  const row = { title: 'Festa', allDay: false, start: '2026-11-12T19:00', end: '2026-11-12T21:00', location: 'Rabat', description: 'noti', campaign: 'c1', repeat: { freq: 'weekly', interval: 2, until: '2026-12-24' } };
  const body = eventToServer(row);
  assert.equal(body.startDate, '2026-11-12'); assert.equal(body.startTime, '19:00');
  assert.equal(body.endDate, '2026-11-12'); assert.equal(body.endTime, '21:00');
  assert.equal(body.campaignId, 'c1');
  assert.deepEqual(body.recurrence, { freq: 'weekly', interval: 2, until: '2026-12-24' });
  const back = eventFromServer({ id: 'x', title: 'Festa', description: 'noti', location: 'Rabat', startDate: '2026-11-12', endDate: '2026-11-12', startTime: '19:00', endTime: '21:00', allDay: false, color: null, status: 'confirmed', campaignId: 'c1', recurrence: { freq: 'weekly', interval: 2, until: '2026-12-24' }, exceptions: [], revision: 2, createdAt: NOW, updatedAt: NOW });
  assert.equal(back.start, '2026-11-12T19:00'); assert.equal(back.end, '2026-11-12T21:00');
  assert.deepEqual(back.repeat, { freq: 'weekly', interval: 2, until: '2026-12-24' });
  assert.equal(back.campaign, 'c1'); assert.equal(back.revision, 2);
  assert.equal(back.poster, null, 'the server has no poster');
  assert.equal(back.profile_id, 'default');
});

test('an all-day event: the local exclusive end becomes the server inclusive last day', () => {
  const body = eventToServer({ title: 'Festa', allDay: true, start: '2026-11-12', end: '2026-11-14' });
  assert.equal(body.startDate, '2026-11-12'); assert.equal(body.endDate, '2026-11-13');
  assert.equal(body.startTime, undefined); assert.equal(body.endTime, undefined);
  const back = eventFromServer({ id: 'x', title: 'Festa', startDate: '2026-11-12', endDate: '2026-11-13', startTime: null, endTime: null, allDay: true, status: 'confirmed', campaignId: null, recurrence: null, exceptions: [], revision: 1, createdAt: NOW, updatedAt: NOW, description: '', location: '' });
  assert.equal(back.start, '2026-11-12'); assert.equal(back.end, '2026-11-14');
  assert.equal(back.allDay, true);
});

test('defensive reads: a timed event without times reads as all-day; a missing end gets 30 minutes', () => {
  const untimed = eventFromServer({ id: 'x', title: 'T', startDate: '2026-11-12', endDate: null, startTime: null, endTime: null, allDay: false, status: 'confirmed', campaignId: null, recurrence: null, exceptions: [], revision: 1, createdAt: NOW, updatedAt: NOW, description: '', location: '' });
  assert.equal(untimed.allDay, true); assert.equal(untimed.end, '2026-11-13');
  const noEnd = eventFromServer({ id: 'x', title: 'T', startDate: '2026-11-12', endDate: null, startTime: '19:00', endTime: null, allDay: false, status: 'confirmed', campaignId: null, recurrence: null, exceptions: [], revision: 1, createdAt: NOW, updatedAt: NOW, description: '', location: '' });
  assert.equal(noEnd.end, '2026-11-12T19:30');
  const noEndMulti = eventFromServer({ id: 'x', title: 'T', startDate: '2026-11-12', endDate: '2026-11-13', startTime: '19:00', endTime: null, allDay: false, status: 'confirmed', campaignId: null, recurrence: null, exceptions: [], revision: 1, createdAt: NOW, updatedAt: NOW, description: '', location: '' });
  assert.equal(noEndMulti.end, '2026-11-13T00:00');
});

test('a campaign maps both ways; goal and target have no server field', () => {
  const body = campaignToServer({ name: 'Festa', notes: 'appuntamenti', from: '2026-11-01', to: '2026-11-28', color: '#C2410C', goal: 'Biljetti', target: 3 });
  assert.deepEqual(body, { name: 'Festa', description: 'appuntamenti', startDate: '2026-11-01', endDate: '2026-11-28', color: '#C2410C' });
  const back = campaignFromServer({ id: 'x', name: 'Festa', description: 'appuntamenti', startDate: '2026-11-01', endDate: '2026-11-28', color: '#C2410C', status: 'planned', revision: 1, createdAt: NOW, updatedAt: NOW, externalId: null });
  assert.equal(back.from, '2026-11-01'); assert.equal(back.to, '2026-11-28');
  assert.equal(back.notes, 'appuntamenti');
  assert.equal(back.goal, ''); assert.equal(back.target, 0, 'goal/target are local-only extras');
  assert.equal(campaignFromServer({ ...back, color: null }).color, '#830026', 'a campaign without a colour keeps the default');
});

test('a slot maps to a server post: day/time, caption↔body, one channel, status done↔posted', () => {
  const body = slotToServer({ title: 'Teaser', day: '2026-11-12', time: '09:00', platforms: ['fb', 'ig'], status: 'done', campaign: 'c1', event: 'e1', caption: 'Il-festa!', notes: 'n', owner: 'Jacques', due: '2026-11-10', category: 'Poster', media_url: 'https://drive.google.com/x', media_name: 'p.jpg' });
  assert.equal(body.title, 'Teaser'); assert.equal(body.body, 'Il-festa!');
  assert.equal(body.channel, 'facebook', 'the first platform names the channel; ig is dropped');
  assert.equal(body.scheduledDate, '2026-11-12'); assert.equal(body.scheduledTime, '09:00');
  assert.equal(body.status, 'posted');
  assert.equal(body.campaignId, 'c1'); assert.equal(body.eventId, 'e1');
  const back = slotFromServer({ id: 'x', title: 'Teaser', body: 'Il-festa!', channel: 'instagram', status: 'ready', scheduledDate: '2026-11-12', scheduledTime: '09:00', campaignId: 'c1', eventId: 'e1', revision: 1, createdAt: NOW, updatedAt: NOW, externalId: null });
  assert.equal(back.day, '2026-11-12'); assert.equal(back.time, '09:00');
  assert.deepEqual(back.platforms, ['ig']);
  assert.equal(back.caption, 'Il-festa!');
  assert.equal(back.notes, ''); assert.equal(back.owner, ''); assert.equal(back.due, '');
  assert.equal(back.category, ''); assert.equal(back.media_url, ''); assert.equal(back.media_name, '');
  assert.equal(back.status, 'ready');
});

test('a slot without a time sends scheduledTime null; scheduled reads as ready, youtube has no local platform', () => {
  assert.equal(slotToServer({ title: 'T', day: '2026-11-12', time: '', platforms: [], status: 'scheduled' }).scheduledTime, null);
  assert.equal(slotToServer({ title: 'T', day: '2026-11-12', time: '', platforms: [], status: 'scheduled' }).status, 'ready');
  assert.deepEqual(slotFromServer({ id: 'x', title: 'T', body: '', channel: 'youtube', status: 'idea', scheduledDate: '2026-11-12', scheduledTime: null, campaignId: null, eventId: null, revision: 1, createdAt: NOW, updatedAt: NOW, externalId: null }).platforms, []);
});

test('a todo maps both ways; the slot link and owner are local-only, one link wins', () => {
  const body = todoToServer({ title: 'Ħu r-ritratti', done: true, due: '2026-11-12', campaign: 'c1', event: '', owner: 'Jacques', notes: 'n', slot: 's1' });
  assert.deepEqual(body, { title: 'Ħu r-ritratti', notes: 'n', done: true, dueDate: '2026-11-12', campaignId: 'c1' });
  const back = todoFromServer({ id: 'x', title: 'Ħu r-ritratti', notes: 'n', dueDate: '2026-11-12', done: true, doneAt: NOW, priority: 'normal', campaignId: 'c1', eventId: null, revision: 1, createdAt: NOW, updatedAt: NOW, externalId: null });
  assert.equal(back.due, '2026-11-12'); assert.equal(back.done, true);
  assert.equal(back.slot, '', 'a task for a post stays general while signed in');
  assert.equal(back.owner, '');
  const both = todoFromServer({ id: 'x', title: 'T', notes: '', dueDate: null, done: false, doneAt: null, priority: 'low', campaignId: 'c1', eventId: 'e1', revision: 1, createdAt: NOW, updatedAt: NOW, externalId: null });
  assert.equal(both.event, 'e1'); assert.equal(both.campaign, '', 'the event link wins when both are set');
});

// ── a mocked server ──────────────────────────────────────────────────────────
const COLL = { '/v1/admin/calendar/events': 'events', '/v1/admin/calendar/campaigns': 'campaigns', '/v1/admin/calendar/posts': 'posts', '/v1/admin/calendar/todos': 'todos' };
const LIST_KEY = { events: 'events', campaigns: 'campaigns', posts: 'posts', todos: 'todos' };

function fakeServer() {
  const db = { events: new Map(), campaigns: new Map(), posts: new Map(), todos: new Map() };
  const calls = [];
  let n = 0;
  const err = (status, code, message) => Object.assign(new Error(message), { status, code });
  async function request(method, path, opts = {}) {
    calls.push({ method, path, body: opts.body, query: opts.query, key: opts.idempotencyKey });
    const m = path.match(/^\/v1\/admin\/calendar\/(events|campaigns|posts|todos)(?:\/([^/]+))?$/);
    if (!m) throw err(404, 'not_found', path);
    const coll = COLL[`/v1/admin/calendar/${m[1]}`];
    const id = m[2];
    const rows = db[coll];
    if (method === 'GET' && !id) {
      const q = opts.query || {};
      const limit = Number(q.limit ?? 50), offset = Number(q.offset ?? 0);
      const all = [...rows.values()];
      return { [LIST_KEY[coll]]: all.slice(offset, offset + limit), total: all.length };
    }
    if (method === 'POST' && !id) {
      const dto = { id: `srv-${++n}`, externalId: null, revision: 1, createdAt: NOW, updatedAt: NOW, ...opts.body };
      rows.set(dto.id, dto);
      return dto;
    }
    const dto = rows.get(id);
    if (method === 'GET' && id) {
      if (!dto) throw err(404, 'not_found', 'gone');
      return dto;
    }
    if (method === 'PATCH' && id) {
      if (!dto) throw err(404, 'not_found', 'gone');
      if (opts.body.revision !== dto.revision) throw err(409, 'conflict', 'stale revision');
      const next = { ...dto, revision: dto.revision + 1, updatedAt: NOW };
      for (const [k, v] of Object.entries(opts.body)) if (k !== 'revision') next[k] = v;
      rows.set(id, next);
      return next;
    }
    if (method === 'DELETE' && id) {
      if (!rows.delete(id)) throw err(404, 'not_found', 'gone');
      return { ok: true };
    }
    throw err(405, 'bad_request', method);
  }
  const seed = (coll, dto) => { db[coll].set(dto.id, dto); return dto; };
  return { db, request, calls, seed };
}
const dtoBase = (extra) => ({ externalId: null, revision: 1, createdAt: NOW, updatedAt: NOW, ...extra });

test('list() pages to the end and leaves out what a local row cannot express', async () => {
  const srv = fakeServer();
  for (let i = 1; i <= 250; i++) srv.seed('events', dtoBase({ id: `e${i}`, title: `E${i}`, startDate: '2026-11-12', endDate: null, startTime: null, endTime: null, allDay: true, description: '', location: '', status: 'confirmed', campaignId: null, recurrence: null, exceptions: [] }));
  srv.seed('events', dtoBase({ id: 'ecx', title: 'Cancelled', startDate: '2026-11-12', endDate: null, startTime: null, endTime: null, allDay: true, description: '', location: '', status: 'cancelled', campaignId: null, recurrence: null, exceptions: [] }));
  srv.seed('campaigns', dtoBase({ id: 'ccx', name: 'Cancelled', description: '', startDate: '2026-11-01', endDate: '2026-11-10', color: '#C2410C', status: 'cancelled' }));
  srv.seed('campaigns', dtoBase({ id: 'c1', name: 'Festa', description: '', startDate: '2026-11-01', endDate: '2026-11-10', color: '#C2410C', status: 'planned' }));
  srv.seed('posts', dtoBase({ id: 'p1', title: 'Planned', body: '', channel: 'facebook', status: 'idea', scheduledDate: '2026-11-12', scheduledTime: null, campaignId: 'c1', eventId: null }));
  srv.seed('posts', dtoBase({ id: 'p0', title: 'No day', body: '', channel: 'facebook', status: 'idea', scheduledDate: null, scheduledTime: null, campaignId: null, eventId: null }));
  srv.seed('todos', dtoBase({ id: 't1', title: 'Task', notes: '', dueDate: null, done: false, doneAt: null, priority: 'normal', campaignId: null, eventId: null }));
  const store = createServerStore({ request: srv.request, uuid: () => 'key' });
  const r = await store.list('default');
  assert.equal(r.events.length, 250, 'paged past one 200-row page; the cancelled event is left out');
  assert.equal(r.campaigns.length, 1);
  assert.equal(r.slots.length, 1, 'a post without a scheduledDate is not a local slot');
  assert.equal(r.todos.length, 1);
  const eventGets = srv.calls.filter((c) => c.path === '/v1/admin/calendar/events');
  assert.deepEqual(eventGets.map((c) => c.query.offset), [0, 200]);
});

test('create validates first (the same Maltese 400 as locally) and sends an Idempotency-Key', async () => {
  const srv = fakeServer();
  const store = createServerStore({ request: srv.request, uuid: () => 'key-1' });
  await assert.rejects(() => store.create('default', { title: '' }), (e) => e.status === 400 && e.message === 'It-titlu huwa meħtieġ.');
  assert.equal(srv.calls.length, 0, 'a refused body never reaches the server');
  const row = await store.create('default', { title: 'Festa', start: '2026-11-12T19:00', end: '2026-11-12T21:00', request_id: 'req-9' });
  assert.equal(row.id, 'srv-1'); assert.equal(row.revision, 1);
  assert.equal(row.title, 'Festa'); assert.equal(row.start, '2026-11-12T19:00');
  const post = srv.calls.find((c) => c.method === 'POST');
  assert.equal(post.key, 'key-1', 'a request_id that is not a uuid falls back to the generated key');
  const uuid = '3f2a9c1e-7b4d-4a6f-9c2e-8d1b0a5f6e7d';
  await store.create('default', { title: 'Festa', start: '2026-11-12T19:00', end: '2026-11-12T21:00', request_id: uuid });
  assert.equal(srv.calls.filter((c) => c.method === 'POST').at(-1).key, uuid, 'a uuid request_id is the idempotency key');
});

test('update sends the revision; a drag has none and always lands', async () => {
  const srv = fakeServer();
  srv.seed('events', dtoBase({ id: 'e1', title: 'Festa', startDate: '2026-11-12', endDate: null, startTime: '19:00', endTime: '21:00', allDay: false, description: '', location: '', status: 'confirmed', campaignId: null, recurrence: null, exceptions: [] }));
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  const merged = await store.update('e1', { title: 'Quddiesa', revision: 1 });
  assert.equal(merged.title, 'Quddiesa'); assert.equal(merged.revision, 2);
  const patch = srv.calls.filter((c) => c.method === 'PATCH').at(-1);
  assert.equal(patch.body.revision, 1);
  const drag = await store.update('e1', { start: '2026-11-13T19:00', end: '2026-11-13T21:00' });
  assert.equal(drag.start, '2026-11-13T19:00'); assert.equal(drag.revision, 3);
  assert.equal(srv.db.events.get('e1').revision, 3, 'the drag landed without a revision');
});

const postDto = (extra) => dtoBase({ id: 'p1', title: 'Festa', body: 'old', channel: 'facebook', status: 'idea', scheduledDate: '2026-11-12', scheduledTime: null, campaignId: null, eventId: null, ...extra });

test('two people change different fields of one post: both changes stay', async () => {
  const srv = fakeServer();
  srv.seed('posts', postDto());
  const [ann, me] = [0, 1].map(() => createServerStore({ request: srv.request, uuid: () => 'k' }));
  const [hers, mine] = [(await ann.list()).slots[0], (await me.list()).slots[0]];
  await ann.updateSlot('p1', { ...hers, caption: 'by Ann' });
  const row = await me.updateSlot('p1', { ...mine, title: 'Festa 2026' });
  assert.equal(row.title, 'Festa 2026'); assert.equal(row.caption, 'by Ann');
  assert.deepEqual(srv.calls.at(-1).body, { title: 'Festa 2026', revision: 2 }, 'only the change is sent, on the fresh revision');
});

test('both change the same field: refused with nothing written, and saving again keeps mine', async () => {
  const srv = fakeServer();
  srv.seed('posts', postDto());
  const [ann, me] = [0, 1].map(() => createServerStore({ request: srv.request, uuid: () => 'k' }));
  const [hers, mine] = [(await ann.list()).slots[0], (await me.list()).slots[0]];
  await ann.updateSlot('p1', { ...hers, title: 'Ann', time: '10:00' });
  await assert.rejects(() => me.updateSlot('p1', { ...mine, title: 'Jien' }), (e) => e.status === 409 && e.code === 'conflict');
  assert.equal(srv.db.posts.get('p1').title, 'Ann');
  await me.list(); // the failed save reloads the screen; the form still carries its old revision
  const row = await me.updateSlot('p1', { ...mine, title: 'Jien' }, { overwrite: true });
  assert.equal(row.title, 'Jien'); assert.equal(row.time, '10:00', 'what I did not touch stays theirs');
});

test('a stale revision the store never saw is refused, not guessed', async () => {
  const srv = fakeServer();
  srv.seed('posts', postDto({ revision: 5 }));
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  await assert.rejects(() => store.updateSlot('p1', { title: 'x', revision: 1 }), (e) => e.status === 409);
  assert.equal(srv.db.posts.get('p1').title, 'Festa');
});

test('a save is one request, and leaves alone what the app cannot show', async () => {
  const srv = fakeServer();
  srv.seed('events', dtoBase({ id: 'e1', title: 'Festa', startDate: '2026-11-12', endDate: null, startTime: '19:00', endTime: '21:00', allDay: false, description: '', location: '', status: 'tentative', campaignId: 'c1', recurrence: null, exceptions: [] }));
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  const e = (await store.list()).events[0];
  srv.calls.length = 0;
  await store.update('e1', { ...e, title: 'Quddiesa' });
  assert.deepEqual(srv.calls.map((c) => [c.method, c.body]), [['PATCH', { title: 'Quddiesa', revision: 1 }]]);
  await store.update('e1', { campaign: '', allDay: true, start: '2026-11-12', end: '2026-11-13' });
  const now = srv.db.events.get('e1');
  assert.equal(now.campaignId, null, 'taking the campaign off reaches the server');
  assert.equal(now.startTime, null, 'an all-day event has no times'); assert.equal(now.status, 'tentative');
});

test('a drag on a stale row lands on top of the other change', async () => {
  const srv = fakeServer();
  srv.seed('posts', postDto());
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  await store.list();
  srv.db.posts.set('p1', postDto({ revision: 2, body: 'by Ann', scheduledDate: '2026-11-20' }));
  const row = await store.updateSlot('p1', { day: '2026-11-15' });
  assert.equal(row.day, '2026-11-15'); assert.equal(row.caption, 'by Ann');
});

test('a second 409 is thrown; a gone row answers the Maltese 404', async () => {
  const srv = fakeServer();
  srv.seed('events', dtoBase({ id: 'e1', title: 'Festa', startDate: '2026-11-12', endDate: null, startTime: '19:00', endTime: '21:00', allDay: false, description: '', location: '', status: 'confirmed', campaignId: null, recurrence: null, exceptions: [] }));
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  // make every PATCH stale: the stored revision keeps moving
  const request = async (method, path, opts) => {
    if (method === 'PATCH') srv.db.events.set('e1', { ...srv.db.events.get('e1'), revision: srv.db.events.get('e1').revision + 1 });
    return srv.request(method, path, opts);
  };
  const stubborn = createServerStore({ request, uuid: () => 'k' });
  await assert.rejects(() => stubborn.update('e1', { title: 'x', revision: 1 }), (e) => e.status === 409);
  await assert.rejects(() => store.update('nope', { title: 'x' }), (e) => e.status === 404 && e.message === 'L-avveniment tneħħa.');
});

test('deleting twice is fine: a 404 is not an error', async () => {
  const srv = fakeServer();
  srv.seed('events', dtoBase({ id: 'e1', title: 'Festa', startDate: '2026-11-12', endDate: null, startTime: null, endTime: null, allDay: true, description: '', location: '', status: 'confirmed', campaignId: null, recurrence: null, exceptions: [] }));
  const store = createServerStore({ request: srv.request, uuid: () => 'k' });
  assert.deepEqual(await store.remove('e1'), { ok: true });
  assert.deepEqual(await store.remove('e1'), { ok: true });
  assert.equal(srv.db.events.size, 0);
});

test('signed out: the local store answers and the server is never asked', async () => {
  const local = { list: (p) => ({ events: [{ id: 'l1', profile_id: p }], campaigns: [], slots: [], todos: [] }) };
  const server = { list: () => { throw new Error('the server must not be asked while signed out'); } };
  const r = await loadLists(false, server, local, 'p1');
  assert.equal(r.loadedFor, 'p1');
  assert.equal(r.events[0].id, 'l1');
  assert.equal((await loadLists(true, createServerStore({ request: async () => ({ events: [], campaigns: [], posts: [], todos: [], total: 0 }) }), local, 'p1')).loadedFor, SERVER_MARKER);
});

test('a failed save reloads the list; a validation refusal does not', async () => {
  let reloaded = 0;
  const reload = async () => { reloaded++; };
  const okStore = { update: async () => ({ id: 'x' }) };
  assert.deepEqual(await serverSave(okStore, 'update', ['x', {}], reload), { id: 'x' });
  assert.equal(reloaded, 0);
  const bad = { update: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } };
  await assert.rejects(() => serverSave(bad, 'update', ['x', {}], reload));
  assert.equal(reloaded, 1, 'a failed save reloads the server list');
  const refused = { create: async () => { throw Object.assign(new Error('It-titlu huwa meħtieġ.'), { status: 400 }); } };
  await assert.rejects(() => serverSave(refused, 'create', ['default', {}], reload));
  assert.equal(reloaded, 1, 'a 400 refusal does not reload');
});
