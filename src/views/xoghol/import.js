// One-time copy of this computer's Xogħol boards into the live server, through
// POST /v1/admin/boards/import (body { profile_id, boards }, nested columns →
// cards → checklist items, every level carrying its local id as externalId).
// Pure JS: buildBoardsImport shapes a document, importBoardsLocal reads the
// stored one and posts it. Local data is never written. Tested in import.test.mjs.
import { STORAGE_KEY } from './local-store.js';

const LIMIT = 2000; // the server's cap on objects over all levels
const byPosition = (a, b) => Number(a?.position ?? 0) - Number(b?.position ?? 0);

/**
 * A local document ({ boards, columns, tasks }) → the import body and its object count.
 * Boards keep their order; columns and cards follow position order; checklist items
 * follow their array order. Rows with an empty id are skipped, and tasks whose
 * column is missing are skipped. Money and start dates have no server field.
 * Throws Error('too-many') when the count exceeds the server's limit.
 */
export function buildBoardsImport(doc, { profileId = 'default' } = {}) {
  const boards = Array.isArray(doc?.boards) ? doc.boards : [];
  const columns = Array.isArray(doc?.columns) ? doc.columns : [];
  const tasks = Array.isArray(doc?.tasks) ? doc.tasks : [];

  const columnsByBoard = new Map();
  for (const c of [...columns].sort(byPosition)) {
    if (!c || !String(c.id ?? '')) continue;
    const boardId = String(c.board_id ?? '');
    if (!columnsByBoard.has(boardId)) columnsByBoard.set(boardId, []);
    columnsByBoard.get(boardId).push(c);
  }
  const tasksByColumn = new Map();
  for (const t of [...tasks].sort(byPosition)) {
    if (!t || !String(t.id ?? '')) continue;
    const columnId = String(t.column_id ?? '');
    if (!tasksByColumn.has(columnId)) tasksByColumn.set(columnId, []);
    tasksByColumn.get(columnId).push(t);
  }

  let count = 0;
  const out = [];
  for (const b of boards) {
    const id = String(b?.id ?? '');
    if (!id) continue;
    const board = { externalId: id, title: String(b.title ?? '') };
    if (b.description) board.description = String(b.description);
    if (b.color) board.color = String(b.color);
    board.columns = [];
    for (const c of columnsByBoard.get(id) ?? []) {
      const column = { externalId: String(c.id), title: String(c.title ?? '') };
      if (c.color) column.color = String(c.color);
      column.cards = [];
      for (const t of tasksByColumn.get(String(c.id)) ?? []) {
        const card = {
          externalId: String(t.id),
          title: String(t.title ?? ''),
          description: String(t.notes ?? ''),
          dueDate: t.due_date || null,
          labels: t.label ? [String(t.label)] : [],
          checklist: [],
        };
        for (const it of Array.isArray(t.checklist) ? t.checklist : []) {
          const itemId = String(it?.id ?? '');
          if (!itemId) continue;
          card.checklist.push({ externalId: itemId, text: String(it.text ?? ''), done: it.done === true });
          count += 1;
        }
        count += 1;
        column.cards.push(card);
      }
      count += 1;
      board.columns.push(column);
    }
    count += 1;
    out.push(board);
  }
  if (count > LIMIT) throw new Error('too-many');
  return { body: { profile_id: String(profileId), boards: out }, count };
}

/**
 * Reads the stored document (missing storage or bad JSON = empty), builds the
 * body and posts it. Nothing is imported when there are no objects: request is
 * not called. Never writes local data.
 */
export async function importBoardsLocal(request, { profileId = 'default' } = {}) {
  let raw = null;
  try {
    if (globalThis.localStorage) raw = globalThis.localStorage.getItem(STORAGE_KEY);
  } catch { /* unreadable: nothing to import */ }
  let doc = {};
  try {
    const d = JSON.parse(raw || 'null');
    if (d && typeof d === 'object') doc = d;
  } catch { /* bad JSON: nothing to import */ }
  const { body, count } = buildBoardsImport(doc, { profileId });
  if (count === 0) return { created: 0, updated: 0, unchanged: 0, items: [] };
  return request('POST', '/v1/admin/boards/import', { body });
}
