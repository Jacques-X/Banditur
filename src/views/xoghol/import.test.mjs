import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoardsImport, importBoardsLocal } from './import.js';
import { STORAGE_KEY } from './local-store.js';

/** A small document: one board, two columns, two cards, one orphan task. */
function doc() {
  return {
    boards: [{ id: 'b1', title: 'Videos', position: 1024, color: 'red' }],
    columns: [
      { id: 'c2', board_id: 'b1', title: 'Għaddej', position: 2048 },
      { id: 'c1', board_id: 'b1', title: 'Lest', position: 1024, color: 'green' },
    ],
    tasks: [
      {
        id: 't2', column_id: 'c1', title: 'B', position: 3072, notes: 'note b',
        due_date: '2026-12-20', label: 'urgent', start_date: '2026-12-01',
        budget_cents: 500, spent_cents: null,
        checklist: [{ id: 'i2', text: 'second', done: true }, { id: 'i1', text: 'first', done: false }],
      },
      { id: 't1', column_id: 'c1', title: 'A', position: 1024, notes: '', due_date: null, label: null, checklist: [] },
      { id: 't3', column_id: 'gone', title: 'Orphan', position: 1 },
    ],
  };
}

/** A request that records its calls and answers with a fixed result. */
function fakeRequest(answer = { created: 0, updated: 0, unchanged: 0, items: [] }) {
  const calls = [];
  const request = async (method, path, options) => {
    calls.push({ method, path, options });
    return answer;
  };
  return { calls, request };
}

function withStorage(raw) {
  globalThis.localStorage = {
    getItem: (k) => (k === STORAGE_KEY ? raw : null),
    setItem: () => { throw new Error('import must never write local data'); },
  };
}

test('nests boards → columns → cards → items, columns and cards in position order', () => {
  const { body, count } = buildBoardsImport(doc());
  assert.equal(body.profile_id, 'default');
  assert.equal(body.boards.length, 1);
  const board = body.boards[0];
  assert.equal(board.externalId, 'b1');
  assert.equal(board.title, 'Videos');
  assert.equal(board.color, 'red');
  // Columns follow position order: c1 (1024) before c2 (2048).
  assert.deepEqual(board.columns.map((c) => c.externalId), ['c1', 'c2']);
  assert.equal(board.columns[0].color, 'green');
  assert.ok(!('color' in board.columns[1]), 'a column without a color leaves it out');
  // Cards follow position order within their column: t1 before t2; the orphan is skipped.
  assert.deepEqual(board.columns[0].cards.map((c) => c.externalId), ['t1', 't2']);
  const card = board.columns[0].cards[1];
  assert.equal(card.description, 'note b');
  assert.equal(card.dueDate, '2026-12-20');
  assert.deepEqual(card.checklist.map((i) => i.externalId), ['i2', 'i1']);
  assert.deepEqual(card.checklist[0], { externalId: 'i2', text: 'second', done: true });
  // Money and start dates have no server field.
  assert.ok(!('budget_cents' in card) && !('spent_cents' in card) && !('start_date' in card));
  // count = boards (1) + columns (2) + cards (2) + items (2) = 7.
  assert.equal(count, 7);
});

test('externalId is String(id) at every level; a label becomes labels', () => {
  const { body } = buildBoardsImport(doc());
  const card = body.boards[0].columns[0].cards[1];
  assert.equal(typeof card.externalId, 'string');
  assert.equal(typeof card.checklist[0].externalId, 'string');
  assert.deepEqual(card.labels, ['urgent']);
  assert.deepEqual(body.boards[0].columns[0].cards[0].labels, []); // no label → empty list
});

test('tasks whose column is missing are skipped', () => {
  const { body, count } = buildBoardsImport(doc());
  const cards = body.boards[0].columns.flatMap((c) => c.cards);
  assert.ok(!cards.some((c) => c.externalId === 't3'));
  assert.equal(count, 7);
  // A task with no column_id at all is skipped too.
  const loose = buildBoardsImport({ boards: [{ id: 'b1', title: 'B' }], columns: [{ id: 'c1', board_id: 'b1', title: 'C', position: 1 }], tasks: [{ id: 't9', title: 'No column', position: 1 }] });
  assert.equal(loose.count, 2);
});

test('over 2000 objects throws too-many', () => {
  const boards = [{ id: 'b1', title: 'B' }];
  const columns = [{ id: 'c1', board_id: 'b1', title: 'C', position: 1 }];
  const cards = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, column_id: 'c1', title: 'T', position: i }));
  // 1 board + 1 column + 2000 cards = 2002 → over the limit.
  assert.throws(() => buildBoardsImport({ boards, columns, tasks: cards(2000) }), (e) => e.message === 'too-many');
  // Exactly 2000 (1 + 1 + 1998) is allowed.
  assert.equal(buildBoardsImport({ boards, columns, tasks: cards(1998) }).count, 2000);
});

test('importBoardsLocal with no data does not call request', async () => {
  const { calls, request } = fakeRequest();
  withStorage(null);
  const result = await importBoardsLocal(request);
  assert.deepEqual(result, { created: 0, updated: 0, unchanged: 0, items: [] });
  assert.equal(calls.length, 0);
  // Bad JSON counts as empty as well.
  withStorage('{not json');
  assert.equal((await importBoardsLocal(request)).created, 0);
  assert.equal(calls.length, 0);
  // No storage at all.
  delete globalThis.localStorage;
  assert.equal((await importBoardsLocal(request)).created, 0);
  assert.equal(calls.length, 0);
});

test('importBoardsLocal posts the built body when there is data', async () => {
  const { calls, request } = fakeRequest({ created: 3, updated: 1, unchanged: 1, items: [] });
  withStorage(JSON.stringify(doc()));
  const result = await importBoardsLocal(request, { profileId: 'default' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].path, '/v1/admin/boards/import');
  assert.deepEqual(calls[0].options.body, buildBoardsImport(doc()).body);
  assert.deepEqual(result, { created: 3, updated: 1, unchanged: 1, items: [] });
});

test('buildBoardsImport does not mutate the input document', () => {
  const input = doc();
  const before = JSON.stringify(input);
  buildBoardsImport(input);
  assert.equal(JSON.stringify(input), before);
  // Missing arrays are treated as empty, not filled in.
  const empty = buildBoardsImport({});
  assert.deepEqual(empty.body.boards, []);
  assert.equal(empty.count, 0);
});
