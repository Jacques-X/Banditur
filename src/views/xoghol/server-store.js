// Xogħol on the own server: the same app-shaped surface as local-store.js, but async and talking to
// /v1/admin/boards/* through lib/server/client.js. One fixed profile (`default`, absent = default);
// requests never name a profile. Pure JS (no runes), so the tests can import it with a mocked
// fetch. Tested in server-store.test.mjs.
//
// Mapping (app row ↔ server DTO):
//  boards  ↔ GET/POST /v1/admin/boards       position: the server has none — boards come in creation
//                          order (oldest first), so the read assigns a dense index; boards cannot be
//                          reordered (no move route), so a left/right shift is a no-op while signed in.
//                          description/color have no app field (dropped on read).
//  columns ↔ /boards/:id/columns             board_id ↔ boardId; title/color/position/revision map
//                          directly. Reorder uses the column move route (dense 0-based position).
//  cards   ↔ /boards/:id/cards               the app's tasks are the server's cards: column_id ↔
//                          columnId, notes ↔ description, due_date ↔ dueDate, label ↔ labels[0]
//                          (a server card may hold more labels; the app shows and keeps only the first).
//                          start_date, budget_cents/spent_cents and checklist-item dates/amounts have
//                          no server field: they stay local (shown while signed in, lost on reload).
//  checklist ↔ /boards/cards/:id/checklist   id/text/done map; the server adds doneAt (no app field).
//                          Ticking is its own atomic route (no revision, cannot conflict); renaming,
//                          removing and reordering items go through the item routes, never the card.
// Positions: the app keeps sparse positions (steps of 1024); the server keeps dense 0-based indexes.
// Writes convert (a move sends the drop index; the caller re-densifies its lists after the answer).
//
// A stale revision answers 409. Moves, renames and dates dragged in the Gantt re-read the row and retry
// once with the fresh revision (one field, the last one wins); a second 409 is thrown (the caller
// reloads the board). The edit dialog sends only what changed since it was opened and keeps both
// people's changes, checklist steps included (lib/server/merge.js); where both changed the same thing
// it throws the 409 and the dialog asks. The server gives checklist steps no revision. Errors are ApiError from the client.
import { request as apiRequest, ApiError } from '../../lib/server/client.js';
import { merge3, changedFields, mergeChecklist } from '../../lib/server/merge.js';
import { DEFAULT_COLUMNS } from '../../../shared/task-rules.js';
import { defaultProfileId } from '../../lib/server/profiles.js';

const P = '/v1/admin/boards';
const PAGE = 200; // the server's largest board page
const cardPath = (id) => `${P}/cards/${id}`;
const itemPath = (cardId, itemId) => `${P}/cards/${cardId}/checklist/${itemId}`;
const columnPath = (id) => `${P}/columns/${id}`;

// ── server DTO → app row ──────────────────────────────────────────────────────
export function boardToRow(dto, index) {
  return {
    id: dto.id, title: dto.title, description: dto.description ?? '', color: dto.color ?? null,
    position: index, revision: dto.revision,
    created_at: dto.createdAt, updated_at: dto.updatedAt,
  };
}

export function columnToRow(dto) {
  return {
    id: dto.id, board_id: dto.boardId, title: dto.title, color: dto.color ?? null,
    position: dto.position, revision: dto.revision,
    created_at: dto.createdAt, updated_at: dto.updatedAt,
  };
}

export function itemToRow(dto) {
  // start_date/due_date/amounts have no server field: they read as null while signed in.
  return {
    id: dto.id, text: dto.text, done: dto.done === true,
    start_date: null, due_date: null, budget_cents: null, spent_cents: null,
  };
}

export function cardToRow(dto) {
  return {
    id: dto.id, board_id: dto.boardId, column_id: dto.columnId,
    title: dto.title, notes: dto.description ?? '',
    start_date: null, due_date: dto.dueDate ?? null,
    label: dto.labels?.[0] ?? null,
    budget_cents: null, spent_cents: null,
    checklist: (dto.checklist ?? []).map(itemToRow),
    position: dto.position, revision: dto.revision,
    created_at: dto.createdAt, updated_at: dto.updatedAt,
  };
}

// ── app fields → server card body ─────────────────────────────────────────────
/** Content fields only: the checklist and the card's place have their own routes; start_date and
 *  the amounts are not expressible and are dropped (they stay local). */
export function cardBody(fields) {
  const body = {};
  if ('title' in fields) body.title = String(fields.title ?? '').trim();
  if ('notes' in fields) body.description = String(fields.notes ?? '');
  if ('due_date' in fields) body.dueDate = fields.due_date || null;
  if ('label' in fields) body.labels = fields.label ? [String(fields.label)] : [];
  return body;
}

/** The app's store over the server. `request` is injectable for the tests (the client's request). */
export function createServerStore({ request = apiRequest } = {}) {
  const prof = () => ({ profile_id: defaultProfileId() });

  /** Every board with its columns and cards, in app shape (one detail read per board, all at once). */
  async function load() {
    const list = await request('GET', P, { query: { limit: PAGE } });
    const all = list?.boards ?? [];
    const details = await Promise.all(all.map((b) => request('GET', `${P}/${b.id}`, { query: prof() })));
    const boards = [];
    const columns = [];
    const tasks = [];
    for (const [i, b] of all.entries()) {
      boards.push(boardToRow(b, i));
      for (const c of details[i]?.columns ?? []) {
        columns.push(columnToRow(c));
        for (const card of c.cards ?? []) tasks.push(cardToRow(card));
      }
    }
    return { boards, columns, tasks };
  }

  /** A board with its default starting columns, like the local create (the server's board starts empty). */
  async function createBoard(title) {
    const board = await request('POST', P, { body: { title }, idempotent: true });
    const row = boardToRow(board, 0);
    const columns = [];
    for (const name of DEFAULT_COLUMNS)
      columns.push(columnToRow(await request('POST', `${P}/${board.id}/columns`, { body: { title: name }, idempotent: true })));
    return { ...row, columns };
  }

  async function createColumn(boardId, title) {
    const row = await request('POST', `${P}/${boardId}/columns`, { body: { title }, idempotent: true });
    return columnToRow(row);
  }

  async function createCard(boardId, columnId, title, extra = {}) {
    const body = { columnId, title };
    if (extra.due_date) body.dueDate = extra.due_date; // start_date is not expressible
    const row = await request('POST', `${P}/${boardId}/cards`, { body, idempotent: true });
    return cardToRow(row);
  }

  /** PATCH with the revision; a stale one re-reads the card and retries once. */
  async function patchCard(id, body, revision) {
    try {
      return await request('PATCH', cardPath(id), { body: { ...body, revision } });
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const fresh = await request('GET', cardPath(id), { query: prof() });
      if (!fresh) throw e;
      return request('PATCH', cardPath(id), { body: { ...body, revision: fresh.revision } });
    }
  }

  /** Save the dialog's content fields. `base`: the card as the dialog was opened. → the server card */
  async function saveContent(id, fields, revision, base, overwrite) {
    const read = () => request('GET', cardPath(id), { query: prof() });
    const was = base ? cardBody(base) : null;
    const mine = cardBody(fields);
    let body = was ? changedFields(Object.fromEntries(Object.keys(mine).map((k) => [k, was[k]])), mine) : mine;
    if (!Object.keys(body).length) return read();
    try {
      return await request('PATCH', cardPath(id), { body: { ...body, revision } });
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409 || !was) throw e;
      const fresh = await read();
      const now = cardBody(cardToRow(fresh));
      const { clashes } = merge3(was, body, now);
      if (clashes.length && !overwrite) throw e;
      return request('PATCH', cardPath(id), { body: { ...body, revision: fresh.revision } });
    }
  }

  /** Save the edit dialog: content, then the place (move route), then the checklist (item routes).
   *  `base`: the card as the dialog was opened, so what someone else changed since is kept; without it
   *  a stale revision is refused. `overwrite`: where both changed the same thing, take the dialog's. */
  async function saveTask(id, fields, revision, { base = null, overwrite = false } = {}) {
    let row = await saveContent(id, fields, revision, base, overwrite);
    if (fields.column_id && fields.column_id !== row.columnId)
      row = await request('POST', `${cardPath(id)}/move`, { body: { columnId: fields.column_id } }); // position: last
    if (Array.isArray(fields.checklist)) {
      const current = row.checklist ?? [];
      let list = fields.checklist;
      if (base) {
        const merged = mergeChecklist(base.checklist ?? [], fields.checklist, current);
        if (merged.clashes.length && !overwrite) throw new ApiError(409, 'conflict', 'a step was renamed by someone else');
        list = merged.list;
      }
      await syncChecklist(id, list, current);
      return cardToRow(await request('GET', cardPath(id), { query: prof() }));
    }
    return cardToRow(row);
  }

  /** Reconcile the checklist: remove what is gone, rename/retick what changed, create and
   *  reorder the rest so the stored order equals the sent order (dense positions, one item at a time). */
  async function syncChecklist(cardId, draft, current) {
    const serverIds = new Set(current.map((i) => i.id));
    const draftIds = new Set(draft.map((x) => String(x.id)));
    for (const it of current)
      if (!draftIds.has(it.id)) await request('DELETE', itemPath(cardId, it.id));
    const byServer = new Map(current.map((i) => [i.id, i]));
    for (const x of draft) {
      const cur = byServer.get(String(x.id));
      if (!cur) continue;
      const patch = {};
      const text = String(x.text ?? '').trim();
      if (text && text !== cur.text) patch.text = text;
      if ((x.done === true) !== (cur.done === true)) patch.done = x.done === true;
      if (Object.keys(patch).length) await request('PATCH', itemPath(cardId, cur.id), { body: patch });
    }
    // Survivors in server order, then each draft item placed at its sent index.
    const order = current.filter((i) => draftIds.has(i.id)).map((i) => i.id);
    for (const [i, x] of draft.entries()) {
      const id = String(x.id);
      const text = String(x.text ?? '').trim();
      if (!text) continue; // empty items are dropped
      if (!serverIds.has(id)) {
        const row = await request('POST', `${P}/cards/${cardId}/checklist`, {
          body: { text, done: x.done === true, position: Math.min(i, order.length) }, idempotent: true,
        });
        order.splice(Math.min(i, order.length), 0, row.id);
        continue;
      }
      if (order[i] !== id) {
        await request('PATCH', itemPath(cardId, id), { body: { position: i } });
        order.splice(order.indexOf(id), 1);
        order.splice(i, 0, id);
      }
    }
  }

  /** Tick or untick one item: its own atomic route, no revision (it cannot conflict). */
  async function tickItem(cardId, itemId, done) {
    const row = await request('PATCH', itemPath(cardId, itemId), { body: { done: done === true } });
    return itemToRow(row);
  }

  async function addStep(cardId, text) {
    const row = await request('POST', `${P}/cards/${cardId}/checklist`, { body: { text }, idempotent: true });
    return itemToRow(row);
  }

  /** Due date only (the card's start_date is not expressible): PATCH with a revision, retry once. */
  async function setDueDate(id, dueDate, revision) {
    return patchCard(id, { dueDate: dueDate || null }, revision);
  }

  /** Move a card to `columnId` at the dense `index` (0-based; past the end means last). */
  async function moveTask(id, columnId, index) {
    try {
      return cardToRow(await request('POST', `${cardPath(id)}/move`, { body: { columnId, position: index } }));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const fresh = await request('GET', cardPath(id), { query: prof() });
      if (!fresh) throw e;
      return cardToRow(await request('POST', `${cardPath(id)}/move`, { body: { columnId, position: index, revision: fresh.revision } }));
    }
  }

  async function renameBoard(id, title, revision) {
    try {
      return boardToRow(await request('PATCH', `${P}/${id}`, { body: { title, revision } }), 0);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const fresh = await request('GET', `${P}/${id}`, { query: prof() });
      if (!fresh) throw e;
      return boardToRow(await request('PATCH', `${P}/${id}`, { body: { title, revision: fresh.revision } }), 0);
    }
  }

  async function renameColumn(id, boardId, title, revision) {
    try {
      return columnToRow(await request('PATCH', columnPath(id), { body: { title, revision } }));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const fresh = await request('GET', `${P}/${boardId}/columns`, { query: prof() });
      const cur = (fresh?.columns ?? []).find((c) => c.id === id);
      if (!cur) throw e;
      return columnToRow(await request('PATCH', columnPath(id), { body: { title, revision: cur.revision } }));
    }
  }

  /** Move a column to the dense `index` within its board. */
  async function moveColumn(id, boardId, index) {
    try {
      return columnToRow(await request('POST', `${columnPath(id)}/move`, { body: { position: index } }));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const fresh = await request('GET', `${P}/${boardId}/columns`, { query: prof() });
      const cur = (fresh?.columns ?? []).find((c) => c.id === id);
      if (!cur) throw e;
      return columnToRow(await request('POST', `${columnPath(id)}/move`, { body: { position: index, revision: cur.revision } }));
    }
  }

  async function deleteTask(id) {
    await request('DELETE', cardPath(id), { query: prof() });
    return { ok: true };
  }

  async function deleteColumn(id) {
    await request('DELETE', columnPath(id), { query: prof() });
    return { ok: true };
  }

  async function deleteBoard(id) {
    await request('DELETE', `${P}/${id}`, { query: prof() });
    return { ok: true };
  }

  return {
    load, createBoard, createColumn, createCard, saveTask, tickItem, addStep, setDueDate,
    moveTask, renameBoard, renameColumn, moveColumn, deleteTask, deleteColumn, deleteBoard,
    syncChecklist,
  };
}

/** The store the board uses right now: the server while signed in, the local one when signed out. */
export const serverStore = createServerStore();
