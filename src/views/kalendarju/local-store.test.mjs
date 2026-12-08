import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCalendarStore, STORAGE_KEY } from './local-store.js';

const mem = (init = {}) => { const m = { ...init }; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, m }; };
const make = (storage = mem()) => { let n = 0; return { storage, store: createCalendarStore(storage, { newId: () => `id${++n}`, now: () => '2026-11-12T10:00:00.000Z' }) }; };
const body = (o = {}) => ({ title: 'Festa', start: '2026-11-12T19:00', end: '2026-11-12T21:00', ...o });
const throws = (fn, status) => assert.throws(fn, (e) => e.status === status);

test('an empty store lists nothing', () => {
  const { store } = make();
  assert.deepEqual(store.list('p1'), { events: [], campaigns: [], slots: [], todos: [] });
});

test('create stores the cleaned event, per profile', () => {
  const { store } = make();
  const e = store.create('p1', body({ title: ' Festa ', location: ' Rabat ' }));
  assert.equal(e.id, 'id1'); assert.equal(e.title, 'Festa'); assert.equal(e.location, 'Rabat');
  assert.equal(e.revision, 0); assert.equal(e.tz, 'Europe/Malta'); assert.equal(e.profile_id, 'p1');
  assert.equal(store.list('p1').events.length, 1);
  assert.equal(store.list('p2').events.length, 0);
});

test('invalid events are refused with a Maltese message and nothing is saved', () => {
  const { store } = make();
  throws(() => store.create('p1', body({ title: '' })), 400);
  throws(() => store.create('p1', body({ end: '2026-11-12T18:00' })), 400);
  assert.equal(store.list('p1').events.length, 0);
});

test('the same request_id returns the same event', () => {
  const { store } = make();
  const a = store.create('p1', body({ request_id: 'r1' }));
  const b = store.create('p1', body({ request_id: 'r1', title: 'Other' }));
  assert.equal(a.id, b.id);
  assert.equal(store.list('p1').events.length, 1);
});

test('update merges, validates and bumps the revision', () => {
  const { store } = make();
  const a = store.create('p1', body());
  const b = store.update(a.id, { title: 'Quddiesa', revision: 0 });
  assert.equal(b.title, 'Quddiesa'); assert.equal(b.start, a.start); assert.equal(b.revision, 1);
  throws(() => store.update(a.id, { end: '2020-01-01T00:00' }), 400);
  assert.equal(store.get(a.id).revision, 1, 'a refused update changes nothing');
  throws(() => store.update('nope', { title: 'x' }), 404);
});

test('a stale revision gets 409 with the current event', () => {
  const { store } = make();
  const a = store.create('p1', body());
  store.update(a.id, { title: 'B' });
  try { store.update(a.id, { title: 'C', revision: 0 }); assert.fail('should throw'); }
  catch (e) { assert.equal(e.status, 409); assert.equal(e.current.title, 'B'); }
});

test('a move without a revision (drag) always lands', () => {
  const { store } = make();
  const a = store.create('p1', body());
  store.update(a.id, { title: 'B' });
  assert.equal(store.update(a.id, { start: '2026-11-13T19:00', end: '2026-11-13T21:00' }).start, '2026-11-13T19:00');
});

test('remove twice is fine', () => {
  const { store } = make();
  const a = store.create('p1', body());
  assert.deepEqual(store.remove(a.id), { ok: true });
  assert.deepEqual(store.remove(a.id), { ok: true });
  assert.equal(store.list('p1').events.length, 0);
});

test('colour labels are gone: an old save with labels opens, and a label sent with an event is not kept', () => {
  const old = { version: 1, events: [{ id: 'e1', profile_id: 'p1', title: 'Festa', label: 'Festa', allDay: false, start: '2026-08-15T19:00', end: '2026-08-15T19:30', campaign: '', revision: 0 }], labels: [{ name: 'Festa', color: '#C2410C', visible: true }] };
  const { store } = make(mem({ [STORAGE_KEY]: JSON.stringify(old) }));
  const listed = store.list('p1');
  assert.equal(listed.events.length, 1);
  assert.equal('labels' in listed, false);
  assert.equal('label' in store.create('p1', body({ label: 'Festa' })), false);
});

test('unreadable storage starts empty and a full disk is reported', () => {
  const { store } = make(mem({ [STORAGE_KEY]: '{oops' }));
  assert.equal(store.list('p1').events.length, 0);
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  throws(() => createCalendarStore(full).create('p1', body()), 507);
});

test('campaigns and slots: per profile, validated, revisions; removing unlinks', () => {
  let n = 0;
  const store = createCalendarStore(mem(), { newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, now: () => 'now' });
  const c = store.createCampaign('p1', { name: 'Festa', from: '2026-06-03', to: '2026-06-21', target: 5, request_id: 'r1' });
  assert.equal(store.createCampaign('p1', { name: 'Festa', from: '2026-06-03', to: '2026-06-21', request_id: 'r1' }).id, c.id, 'idempotent');
  throws(() => store.createCampaign('p1', { name: 'X', from: '2026-06-03', to: '2026-06-01' }), 400);
  const e = store.create('p1', body({ campaign: c.id }));
  const s = store.createSlot('p1', { title: 'Teaser', day: '2026-06-10', platforms: ['ig'], campaign: c.id, event: e.id });
  assert.equal(s.status, 'idea');
  assert.equal(store.list('p2').slots.length, 0);
  assert.equal(store.updateSlot(s.id, { status: 'done', post_id: 'p-9', revision: 0 }).revision, 1);
  throws(() => store.updateSlot(s.id, { title: 'Old', revision: 0 }), 409);
  throws(() => store.updateCampaign('gone', { name: 'X' }), 404);
  store.remove(e.id);
  assert.equal(store.list('p1').slots[0].event, '', 'slot lost the deleted event');
  store.removeCampaign(c.id);
  const left = store.list('p1');
  assert.equal(left.campaigns.length, 0);
  assert.equal(left.slots[0].campaign, '');
  store.removeSlot(s.id); store.removeSlot(s.id);
  assert.equal(store.list('p1').slots.length, 0);
});

test('an old saved calendar without campaigns or slots still opens', () => {
  const { store } = make(mem({ [STORAGE_KEY]: JSON.stringify({ version: 1, events: [] }) }));
  assert.deepEqual(store.list('p1').campaigns, []);
  assert.deepEqual(store.list('p1').slots, []);
});

test('a change made behind the store is seen by the next read; a failed save leaves nothing behind', () => {
  const { storage, store } = make();
  const e = store.create('p1', body());
  const saved = storage.m[STORAGE_KEY];
  store.update(e.id, { title: 'Ġdid' });
  storage.m[STORAGE_KEY] = saved; // Undo puts the older document back
  assert.equal(store.list('p1').events[0].title, 'Festa');
  const real = storage.setItem;
  storage.setItem = () => { throw new Error('quota'); };
  throws(() => store.update(e.id, { title: 'Ma jissejvjax' }), 507);
  throws(() => store.createSlot('p1', { title: 'Teaser', day: '2026-06-10', platforms: ['ig'] }), 507);
  storage.setItem = real;
  assert.equal(store.list('p1').events[0].title, 'Festa');
  assert.equal(store.list('p1').events[0].revision, 0);
  assert.equal(store.list('p1').slots.length, 0);
});

test('a stale revision is refused with the stored row attached', () => {
  const { store } = make();
  const e = store.create('p1', body());
  store.update(e.id, { title: 'B', revision: 0 });
  assert.throws(() => store.update(e.id, { title: 'C', revision: 0 }), (err) => err.status === 409 && err.current.title === 'B' && err.current.revision === 1);
});
