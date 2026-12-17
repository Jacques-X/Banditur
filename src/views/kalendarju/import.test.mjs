// import.test.mjs: the import body (externalIds, links renamed only when the target is in the
// import, rows without a usable id skipped, the 1000 limit, the input never mutated) and
// importCalendarLocal (no or broken data sends nothing; data posts once). Mocked request.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCalendarImport, importCalendarLocal } from './import.js';
import { STORAGE_KEY } from './local-store.js';
import { slotToServer } from './server-store.js';

// A fake request that records every call.
function recordingRequest(answer = null) {
  const calls = [];
  const request = (...args) => { calls.push(args); return Promise.resolve(answer); };
  return { request, calls };
}

// Run fn with the stored document set to `raw` (undefined = no localStorage at all).
async function withStored(raw, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
  const prev = globalThis.localStorage;
  try {
    globalThis.localStorage = raw === undefined ? undefined : { getItem: (k) => (k === STORAGE_KEY ? raw : null) };
    return await fn();
  } finally {
    if (had) globalThis.localStorage = prev;
    else delete globalThis.localStorage;
  }
}

test('links become externalIds when the linked row is in the import; posts are the mapped slots', () => {
  const doc = {
    campaigns: [{ id: 'c1', name: 'Festa', from: '2026-11-01', to: '2026-11-28' }],
    events: [{ id: 'e1', title: 'Festa', allDay: true, start: '2026-11-12', end: '2026-11-13', campaign: 'c1' }],
    slots: [{ id: 's1', title: 'Teaser', day: '2026-11-12', campaign: 'c1', event: 'e1' }],
    todos: [{ id: 't1', title: 'Appuntament', campaign: 'c1' }],
  };
  const { body, count } = buildCalendarImport(doc);
  assert.equal(count, 4);
  assert.equal(body.profile_id, 'default');

  assert.equal(body.events[0].externalId, 'e1');
  assert.equal(body.events[0].campaignExternalId, 'c1');
  assert.ok(!('campaignId' in body.events[0]), 'the plain campaignId is removed');

  // The post is slotToServer's output with the links renamed and the externalId added.
  const expected = slotToServer(doc.slots[0]);
  delete expected.campaignId;
  delete expected.eventId;
  expected.campaignExternalId = 'c1';
  expected.eventExternalId = 'e1';
  expected.externalId = 's1';
  assert.deepEqual(body.posts[0], expected);

  assert.equal(body.todos[0].campaignExternalId, 'c1');
  assert.ok(!('campaignId' in body.todos[0]));
});

test('a link to a row outside the import is dropped, not an error', () => {
  const { body } = buildCalendarImport({
    slots: [{ id: 's1', title: 'T', day: '2026-01-02', campaign: 'gone', event: 'gone' }],
    todos: [{ id: 't1', title: 'K', event: 'gone' }],
  });
  const post = body.posts[0];
  assert.ok(!('campaignExternalId' in post) && !('eventExternalId' in post));
  assert.ok(!('campaignId' in post) && !('eventId' in post));
  assert.ok(!('campaignExternalId' in body.todos[0]) && !('eventId' in body.todos[0]));
  assert.equal(body.campaigns.length, 0);
});

test('rows whose id is empty or over 80 characters are skipped; a link to them is dropped too', () => {
  const { body, count } = buildCalendarImport({
    campaigns: [
      { id: '', name: 'empty id' },
      { id: null, name: 'no id' },
      { id: 'x'.repeat(81), name: 'too long' },
      { id: 'x'.repeat(80), name: 'exactly 80' },
    ],
    events: [{ id: 'e1', title: 'T', campaign: 'x' }],
  });
  assert.equal(count, 2);
  assert.equal(body.campaigns.length, 1);
  assert.equal(body.campaigns[0].externalId, 'x'.repeat(80));
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].externalId, 'e1');
  assert.ok(!('campaignExternalId' in body.events[0]), 'a skipped row is not in the import');
});

test('more than 1000 items throws too-many; exactly 1000 is fine', () => {
  const many = (n) => ({ events: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, title: 'T' })) });
  assert.throws(() => buildCalendarImport(many(1001)), { message: 'too-many' });
  assert.equal(buildCalendarImport(many(1000)).count, 1000);
});

test('missing arrays count as empty', () => {
  const { body, count } = buildCalendarImport({});
  assert.equal(count, 0);
  assert.deepEqual(body, { profile_id: 'default', campaigns: [], events: [], posts: [], todos: [] });
  assert.equal(buildCalendarImport(null).count, 0);
  assert.equal(buildCalendarImport({}, { profileId: 'p7' }).body.profile_id, 'p7');
});

test('buildCalendarImport does not mutate its input', () => {
  const doc = {
    campaigns: [{ id: 'c1', name: 'Festa' }],
    events: [{ id: 'e1', title: 'T', campaign: 'c1' }],
    slots: [{ id: 's1', title: 'P', day: '2026-01-02', campaign: 'c1', event: 'e1' }],
    todos: [{ id: 't1', title: 'K', event: 'e1' }],
  };
  const before = JSON.stringify(doc);
  buildCalendarImport(doc);
  assert.equal(JSON.stringify(doc), before, 'the document and its rows are untouched');
  assert.equal(doc.slots[0].campaign, 'c1', 'the slot keeps its plain link field');
});

test('importCalendarLocal with no or broken data does not call request', async () => {
  const { request, calls } = recordingRequest();
  await withStored(undefined, async () => {
    assert.deepEqual(await importCalendarLocal(request), { created: 0, updated: 0, unchanged: 0, items: [] });
  });
  await withStored(null, async () => {
    assert.deepEqual(await importCalendarLocal(request), { created: 0, updated: 0, unchanged: 0, items: [] });
  });
  await withStored('{not json', async () => {
    assert.deepEqual(await importCalendarLocal(request), { created: 0, updated: 0, unchanged: 0, items: [] });
  });
  await withStored(JSON.stringify({ events: [], campaigns: [], slots: [], todos: [] }), async () => {
    assert.deepEqual(await importCalendarLocal(request), { created: 0, updated: 0, unchanged: 0, items: [] });
  });
  assert.equal(calls.length, 0, 'no request was made');
});

test('importCalendarLocal posts the body once when the local calendar has rows, and never writes it', async () => {
  const doc = JSON.stringify({ events: [{ id: 'e1', title: 'T' }], slots: [{ id: 's1', title: 'P', day: '2026-01-02' }] });
  const { request, calls } = recordingRequest({ created: 2, updated: 0, unchanged: 0, items: [] });
  const writes = [];
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
  const prev = globalThis.localStorage;
  try {
    globalThis.localStorage = {
      getItem: (k) => (k === STORAGE_KEY ? doc : null),
      setItem: (k, v) => writes.push([k, v]),
    };
    const result = await importCalendarLocal(request, { profileId: 'p7' });
    assert.deepEqual(result, { created: 2, updated: 0, unchanged: 0, items: [] }, 'the server answer is returned as it is');
    assert.equal(calls.length, 1);
    const [method, path, opts] = calls[0];
    assert.equal(method, 'POST');
    assert.equal(path, '/v1/admin/calendar/import');
    assert.equal(opts.body.profile_id, 'p7');
    assert.equal(opts.body.events[0].externalId, 'e1');
    assert.equal(opts.body.posts[0].externalId, 's1');
    assert.equal(writes.length, 0, 'the import never writes local data');
  } finally {
    if (had) globalThis.localStorage = prev;
    else delete globalThis.localStorage;
  }
});
