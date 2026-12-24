// server-store.test.mjs — the Xogħol store over /v1/admin/boards/*: field mapping both ways,
// creates with the idempotency key, moves with dense positions, checklist ticking and sync,
// a stale revision (409) re-read and retried once, failures thrown as ApiError (the caller
// rolls back and toasts), and a fresh empty start. Mocked fetch; no real server needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServerStore, boardToRow, columnToRow, cardToRow, itemToRow, cardBody } from './server-store.js';
import { ApiError } from '../../lib/server/client.js';
import { DEFAULT_COLUMNS } from '../../../shared/task-rules.js';

// ── mocked fetch ─────────────────────────────────────────────────────────────
const reply = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});

/** handlers: { "METHOD /path": [response, …] } — each key answers in order; the last repeats. */
function mockFetch(handlers) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, headers: init.headers || {} });
    const key = `${init.method} ${u.pathname}`;
    const queue = handlers[key];
    if (!queue) throw new Error(`unexpected request: ${key}`);
    const res = queue.length > 1 ? queue.shift() : queue[0];
    return res;
  };
  return calls;
}

const boardDto = (over = {}) => ({
  id: 'b1', externalId: null, title: 'Videos', description: '', color: null,
  columnCount: 1, cardCount: 1, revision: 3,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', ...over,
});
const columnDto = (over = {}) => ({
  id: 'c1', boardId: 'b1', externalId: null, title: 'Biex isir', color: null, position: 0, revision: 2,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', ...over,
});
const itemDto = (over = {}) => ({
  id: 'i1', externalId: null, text: 'Ammont', done: false, doneAt: null, position: 0,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', ...over,
});
const cardDto = (over = {}) => ({
  id: 'k1', boardId: 'b1', columnId: 'c1', externalId: null, title: 'Kompitu',
  description: 'Noti', dueDate: '2026-02-03', labels: ['red'], position: 0,
  checklist: [itemDto()], checklistDone: 0, checklistTotal: 1, revision: 4,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', ...over,
});

// ── field mapping both ways ──────────────────────────────────────────────────
test('a card reads as a task: column_id, notes, due_date, label, checklist', () => {
  const row = cardToRow(cardDto());
  assert.equal(row.column_id, 'c1');
  assert.equal(row.board_id, 'b1');
  assert.equal(row.notes, 'Noti');
  assert.equal(row.due_date, '2026-02-03');
  assert.equal(row.label, 'red');
  assert.equal(row.revision, 4);
  assert.equal(row.position, 0);
  // the server cannot express these: they read as empty while signed in
  assert.equal(row.start_date, null);
  assert.equal(row.budget_cents, null);
  assert.equal(row.spent_cents, null);
  assert.deepEqual(row.checklist, [{ id: 'i1', text: 'Ammont', done: false, start_date: null, due_date: null, budget_cents: null, spent_cents: null }]);
});

test('a card without labels or due date reads empty, not missing', () => {
  const row = cardToRow(cardDto({ dueDate: null, labels: [], checklist: [] }));
  assert.equal(row.due_date, null);
  assert.equal(row.label, null);
  assert.deepEqual(row.checklist, []);
});

test('task fields become a card body: notes→description, label→labels, local fields dropped', () => {
  const body = cardBody({ title: '  Titlu ', notes: 'Noti', due_date: '2026-02-03', label: 'red', start_date: '2026-02-01', budget_cents: 100, checklist: [] });
  assert.deepEqual(body, { title: 'Titlu', description: 'Noti', dueDate: '2026-02-03', labels: ['red'] });
  assert.deepEqual(cardBody({ due_date: null, label: null }), { dueDate: null, labels: [] });
});

test('boards and columns read with their app shape (boards get a dense creation-order position)', () => {
  assert.deepEqual(boardToRow(boardDto(), 1), {
    id: 'b1', title: 'Videos', description: '', color: null, position: 1, revision: 3,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z',
  });
  assert.deepEqual(columnToRow(columnDto()), {
    id: 'c1', board_id: 'b1', title: 'Biex isir', color: null, position: 0, revision: 2,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z',
  });
  assert.deepEqual(itemToRow(itemDto({ done: true })), {
    id: 'i1', text: 'Ammont', done: true, start_date: null, due_date: null, budget_cents: null, spent_cents: null,
  });
});

// ── load: a fresh start is empty ─────────────────────────────────────────────
test('load() starts empty when the server has no boards', async () => {
  const calls = mockFetch({ 'GET /v1/admin/boards': [reply(200, { boards: [], total: 0 })] });
  const store = createServerStore();
  const r = await store.load();
  assert.deepEqual(r, { boards: [], columns: [], tasks: [] });
  assert.equal(calls[0].query.limit, '200');
});

test('load() reads every board with its columns and cards, oldest first', async () => {
  const calls = mockFetch({
    'GET /v1/admin/boards': [reply(200, { boards: [boardDto(), boardDto({ id: 'b2', title: 'Elementi' })], total: 2 })],
    'GET /v1/admin/boards/b1': [reply(200, { ...boardDto(), columns: [columnDto({ cards: [cardDto()] })] })],
    'GET /v1/admin/boards/b2': [reply(200, { ...boardDto({ id: 'b2', title: 'Elementi' }), columns: [] })],
  });
  const r = await createServerStore().load();
  assert.deepEqual(r.boards.map((b) => [b.id, b.title, b.position]), [['b1', 'Videos', 0], ['b2', 'Elementi', 1]]);
  assert.equal(r.columns.length, 1);
  assert.equal(r.columns[0].board_id, 'b1');
  assert.equal(r.tasks.length, 1);
  assert.equal(r.tasks[0].id, 'k1');
  assert.equal(calls[1].query.profile_id, 'default'); // the single server profile
});

// ── creates (optimistic replace: the tmp row is swapped for the server's) ────
test('createBoard() creates the board and its default columns', async () => {
  const calls = mockFetch({
    'POST /v1/admin/boards': [reply(201, boardDto())],
    'POST /v1/admin/boards/b1/columns': DEFAULT_COLUMNS.map((name) => reply(201, columnDto({ title: name }))),
  });
  const { columns, ...row } = await createServerStore().createBoard('Videos');
  assert.equal(row.title, 'Videos');
  assert.equal(columns.length, DEFAULT_COLUMNS.length);
  assert.deepEqual(columns.map((c) => c.title), DEFAULT_COLUMNS);
  assert.ok(calls[0].headers['Idempotency-Key']); // the create honours the idempotency key
  assert.deepEqual(calls[0].body, { title: 'Videos' });
});

test('createCard() posts columnId, title and the due date; the start date is dropped', async () => {
  const calls = mockFetch({ 'POST /v1/admin/boards/b1/cards': [reply(201, cardDto({ dueDate: '2026-02-03' }))] });
  const row = await createServerStore().createCard('b1', 'c1', 'Kompitu', { start_date: '2026-02-01', due_date: '2026-02-03' });
  assert.deepEqual(calls[0].body, { columnId: 'c1', title: 'Kompitu', dueDate: '2026-02-03' });
  assert.ok(calls[0].headers['Idempotency-Key']);
  assert.equal(row.due_date, '2026-02-03');
  assert.equal(row.start_date, null); // not expressible: stays local on screen only
});

test('createColumn() posts the title; the position defaults to last', async () => {
  const calls = mockFetch({ 'POST /v1/admin/boards/b1/columns': [reply(201, columnDto({ title: 'Għaddej', position: 1 }))] });
  const row = await createServerStore().createColumn('b1', 'Għaddej');
  assert.deepEqual(calls[0].body, { title: 'Għaddej' });
  assert.equal(row.title, 'Għaddej');
  assert.equal(row.position, 1);
});

// ── move and the stale revision ──────────────────────────────────────────────
test('moveTask() posts the card at the dense index', async () => {
  const calls = mockFetch({ 'POST /v1/admin/boards/cards/k1/move': [reply(200, cardDto({ position: 2, columnId: 'c2' }))] });
  const row = await createServerStore().moveTask('k1', 'c2', 2);
  assert.deepEqual(calls[0].body, { columnId: 'c2', position: 2 });
  assert.equal(row.position, 2);
  assert.equal(row.column_id, 'c2');
});

test('a stale revision re-reads the card and retries once with the fresh revision', async () => {
  const calls = mockFetch({
    'POST /v1/admin/boards/cards/k1/move': [reply(409, { error: { code: 'conflict', message: 'stale' } }), reply(200, cardDto())],
    'GET /v1/admin/boards/cards/k1': [reply(200, cardDto({ revision: 7 }))],
  });
  const row = await createServerStore().moveTask('k1', 'c1', 1);
  assert.deepEqual(calls[2].body, { columnId: 'c1', position: 1, revision: 7 });
  assert.equal(row.revision, 4);
});

test('a second 409 is thrown (the caller reloads the board)', async () => {
  mockFetch({
    'POST /v1/admin/boards/cards/k1/move': [reply(409, { error: { code: 'conflict', message: 'stale' } }), reply(409, { error: { code: 'conflict', message: 'stale' } })],
    'GET /v1/admin/boards/cards/k1': [reply(200, cardDto({ revision: 7 }))],
  });
  await assert.rejects(createServerStore().moveTask('k1', 'c1', 1), (e) => e instanceof ApiError && e.status === 409);
});

// ── checklist ────────────────────────────────────────────────────────────────
test('tickItem() patches the item with done; ticking never conflicts', async () => {
  const calls = mockFetch({ 'PATCH /v1/admin/boards/cards/k1/checklist/i1': [reply(200, itemDto({ done: true, doneAt: '2026-01-03T00:00:00.000Z' }))] });
  const row = await createServerStore().tickItem('k1', 'i1', true);
  assert.deepEqual(calls[0].body, { done: true });
  assert.equal(row.done, true);
});

test('addStep() posts the item text at the end', async () => {
  const calls = mockFetch({ 'POST /v1/admin/boards/cards/k1/checklist': [reply(201, itemDto({ id: 'i9', text: 'Punt ġdid', position: 1 }))] });
  const row = await createServerStore().addStep('k1', 'Punt ġdid');
  assert.deepEqual(calls[0].body, { text: 'Punt ġdid' });
  assert.equal(row.id, 'i9');
});

test('syncChecklist() removes what is gone, renames and reorders the rest', async () => {
  const calls = mockFetch({
    'DELETE /v1/admin/boards/cards/k1/checklist/i2': [reply(200, { ok: true })],
    'PATCH /v1/admin/boards/cards/k1/checklist/i1': [reply(200, itemDto({ text: 'Mibdul' })), reply(200, itemDto({ position: 1 }))],
    'POST /v1/admin/boards/cards/k1/checklist': [reply(201, itemDto({ id: 'i3', text: 'Ġdid', position: 2 }))],
  });
  // server: [i1 "Ammont"(0), i2 "Qed imiss"(1)] → draft: [i1 renamed, i3 new, …] i2 removed
  await createServerStore().syncChecklist('k1', [
    { id: 'i1', text: 'Mibdul', done: false },
    { id: 'i3', text: 'Ġdid', done: false },
  ], [itemDto(), itemDto({ id: 'i2', text: 'Qed imiss', position: 1 })]);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    'DELETE /v1/admin/boards/cards/k1/checklist/i2',
    'PATCH /v1/admin/boards/cards/k1/checklist/i1',
    'POST /v1/admin/boards/cards/k1/checklist',
  ]);
  assert.deepEqual(calls[1].body, { text: 'Mibdul' });
  assert.deepEqual(calls[2].body, { text: 'Ġdid', done: false, position: 1 });
});

// ── the edit dialog save ─────────────────────────────────────────────────────
test('saveTask() patches the content, then moves the card to the new column', async () => {
  const calls = mockFetch({
    'PATCH /v1/admin/boards/cards/k1': [reply(200, cardDto())],
    'POST /v1/admin/boards/cards/k1/move': [reply(200, cardDto({ columnId: 'c2', revision: 5 }))],
  });
  const row = await createServerStore().saveTask('k1', { title: 'Ġdid', notes: '', due_date: null, label: null, column_id: 'c2' }, 4);
  assert.deepEqual(calls[0].body, { title: 'Ġdid', description: '', dueDate: null, labels: [], revision: 4 });
  assert.deepEqual(calls[1].body, { columnId: 'c2' }); // position: last in the new column
  assert.equal(row.column_id, 'c2');
  assert.equal(row.revision, 5);
});

test('saveTask() syncs the checklist and re-reads the card', async () => {
  const calls = mockFetch({
    'PATCH /v1/admin/boards/cards/k1': [reply(200, cardDto())],
    'GET /v1/admin/boards/cards/k1': [reply(200, cardDto({ revision: 5, checklist: [itemDto({ done: true, doneAt: '2026-01-03T00:00:00.000Z' })] }))],
  });
  const row = await createServerStore().saveTask('k1', { title: 'Kompitu', checklist: [{ id: 'i1', text: 'Ammont', done: false }] }, 4);
  assert.equal(calls.length, 2); // content patch, then the re-read (the item is unchanged)
  assert.equal(row.checklist[0].done, true);
  assert.equal(row.revision, 5);
});

// A card kept in memory that answers like the server: a stale revision is a 409, steps have no revision.
function fakeCard(over = {}) {
  let card = cardDto(over);
  const log = [];
  const request = async (method, path, { body } = {}) => {
    log.push({ method, path, body });
    const item = path.split('/checklist/')[1];
    if (method === 'GET') return structuredClone(card);
    if (method === 'DELETE') { card.checklist = card.checklist.filter((i) => i.id !== item); return { ok: true }; }
    if (method === 'POST') { const row = itemDto({ id: `n${card.checklist.length}`, text: body.text, done: body.done }); card.checklist.splice(body.position, 0, row); return row; }
    if (item) { const row = card.checklist.find((i) => i.id === item); Object.assign(row, body); return { ...row }; }
    if (body.revision !== card.revision) throw new ApiError(409, 'conflict', 'stale');
    card = { ...card, ...body, revision: card.revision + 1 };
    return structuredClone(card);
  };
  return { store: createServerStore({ request }), log, get card() { return card; } };
}
const opened = (srv) => { const r = cardToRow(structuredClone(srv.card)); return { base: r, form: { title: r.title, notes: r.notes, due_date: r.due_date, label: r.label, checklist: r.checklist.map((x) => ({ ...x })) } }; };

test('two people save the same card: both changes stay, the steps too', async () => {
  const srv = fakeCard({ labels: ['red', 'extra'] });
  const ann = opened(srv), me = opened(srv);
  await srv.store.saveTask('k1', { ...ann.form, notes: 'by Ann', checklist: [{ ...ann.form.checklist[0], done: true }, { id: 'x1', text: 'Ann added', done: false }] }, ann.base.revision, { base: ann.base });
  await srv.store.saveTask('k1', { ...me.form, title: 'Mine', checklist: [...me.form.checklist, { id: 'x2', text: 'I added', done: false }] }, me.base.revision, { base: me.base });
  assert.equal(srv.card.title, 'Mine'); assert.equal(srv.card.description, 'by Ann');
  assert.deepEqual(srv.card.labels, ['red', 'extra'], 'a label the app does not show is left alone');
  assert.equal(srv.card.checklist[0].done, true, 'the tick stays');
  assert.deepEqual(srv.card.checklist.map((i) => i.text).sort(), ['Ammont', 'Ann added', 'I added']);
});

test('both change the same field or step: refused, then "save anyway" keeps mine and the rest of theirs', async () => {
  const srv = fakeCard();
  const ann = opened(srv), me = opened(srv);
  await srv.store.saveTask('k1', { ...ann.form, title: 'Ann', notes: 'by Ann' }, ann.base.revision, { base: ann.base });
  const mine = { ...me.form, title: 'Mine' };
  await assert.rejects(srv.store.saveTask('k1', mine, me.base.revision, { base: me.base }), (e) => e.status === 409);
  assert.equal(srv.card.title, 'Ann');
  await srv.store.saveTask('k1', mine, srv.card.revision, { base: me.base, overwrite: true });
  assert.equal(srv.card.title, 'Mine'); assert.equal(srv.card.description, 'by Ann');
  srv.card.checklist[0].text = 'Ann renamed'; // steps have no revision: no 409 from the server
  const renamed = { ...me.form, title: 'Mine', notes: 'by Ann', checklist: [{ ...me.form.checklist[0], text: 'I renamed' }] };
  await assert.rejects(srv.store.saveTask('k1', renamed, srv.card.revision, { base: { ...me.base, title: 'Mine', notes: 'by Ann' } }), (e) => e.status === 409);
  assert.equal(srv.card.checklist[0].text, 'Ann renamed');
});

test('load() asks for every board at once', async () => {
  let open = 0, most = 0;
  const request = async (method, path) => {
    if (path === '/v1/admin/boards') return { boards: ['b1', 'b2', 'b3'].map((id) => boardDto({ id })), total: 3 };
    most = Math.max(most, ++open);
    await new Promise((r) => setTimeout(r, 5));
    open--;
    return { columns: [columnDto({ id: `c-${path.split('/').at(-1)}` })] };
  };
  const r = await createServerStore({ request }).load();
  assert.equal(most, 3);
  assert.deepEqual(r.columns.map((c) => c.id), ['c-b1', 'c-b2', 'c-b3'], 'in board order');
});

// ── failures ─────────────────────────────────────────────────────────────────
test('a failure is thrown as ApiError so the caller rolls back and toasts', async () => {
  mockFetch({ 'POST /v1/admin/boards/b1/cards': [reply(400, { error: { code: 'bad_request', message: 'Titlu meħtieġ', fields: { title: 'meħtieġ' } } })] });
  await assert.rejects(createServerStore().createCard('b1', 'c1', ''), (e) =>
    e instanceof ApiError && e.status === 400 && e.code === 'bad_request' && e.fields.title === 'meħtieġ');
});

test('renameBoard() retries once after a 409 with the fresh revision', async () => {
  const calls = mockFetch({
    'PATCH /v1/admin/boards/b1': [reply(409, { error: { code: 'conflict', message: 'stale' } }), reply(200, boardDto({ title: 'Ġdid', revision: 9 }))],
    'GET /v1/admin/boards/b1': [reply(200, boardDto({ revision: 9 }))],
  });
  const row = await createServerStore().renameBoard('b1', 'Ġdid', 3);
  assert.deepEqual(calls[2].body, { title: 'Ġdid', revision: 9 });
  assert.equal(row.title, 'Ġdid');
});
