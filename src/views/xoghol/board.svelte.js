// Xogħol state: loads the boards and applies changes optimistically (the screen updates at once;
// a failed save is rolled back with a toast). Signed out the boards are kept on this computer
// (local-store.js, untouched); signed in they live on the own server (server-store.js, profile
// `default`) and start empty — local data is never migrated. The exported names stay the same.
// While signed in, fields the server cannot express (start dates, budgets, step dates/amounts)
// stay in the lists on screen but are lost on reload (see server-store.js).
import { localTasks, STORAGE_KEY } from './local-store.js';
import { serverStore } from './server-store.js';
import { server, signOut } from '../../lib/server/session.svelte.js';
import { withUndo } from '../../lib/undo.js';
import { toast, ls } from '../../lib/app.svelte.js';
import { serverError, XOGHOL_SERVER } from '../../strings.js';
import { cardsIn, sortedColumns, planMove, positionAt, itemId, TASK_LIMITS } from './model.js';

const signedIn = () => server.signedIn;

// Fields the server cannot hold are still shown on screen; the user is told once per launch that
// they will not survive a reload.
const localHints = new Set();
function localHint(key, text) {
  if (localHints.has(key)) return;
  localHints.add(key);
  toast(text, 'warn');
}

export const board = $state({
  profileId: '',
  boardId: '',      // the board on screen (remembered per profile)
  boards: [],
  columns: [],
  tasks: [],
  loaded: false,
  loading: false,
  error: '',
  dragging: false,
});

let pending = 0; // local writes in flight: polling waits until they finish
let seq = 0;
const uuid = () => crypto.randomUUID();
const clone = (x) => JSON.parse(JSON.stringify(x));
export const isTemp = (id) => String(id).startsWith('tmp-');

/**
 * Delete now with an Undo in the toast (the saved value is put back) — only for the local store:
 * server data cannot be put back from localStorage, so a signed-in delete just reports.
 */
export async function undoable(message, change) {
  if (signedIn()) {
    await change();
    toast(message, 'ok');
    return null;
  }
  return withUndo(STORAGE_KEY, message, change, () => load(board.profileId, { quiet: true, force: true }));
}

const api = (path, options) => localTasks.request(options);

/** Load (or refresh, with quiet) the boards: the server while signed in, the local store when signed out. */
export async function load(profileId, { quiet = false, force = false } = {}) {
  if (profileId !== board.profileId) {
    Object.assign(board, { profileId, boardId: '', boards: [], columns: [], tasks: [], loaded: false, error: '' });
    quiet = false;
  }
  if (quiet && !force && (pending || board.dragging)) return;
  const my = ++seq;
  if (!quiet) board.loading = true;
  try {
    const r = signedIn() ? await serverStore.load() : await api('/api/tasks', { query: { profile_id: profileId } });
    if (my !== seq || profileId !== board.profileId) return;
    if (quiet && !force && (pending || board.dragging)) return; // a local change started meanwhile; next poll catches up
    board.boards = r?.boards || [];
    board.columns = r?.columns || [];
    board.tasks = r?.tasks || [];
    pickBoard();
    board.loaded = true;
    board.error = '';
  } catch (e) {
    if (my === seq && !quiet) board.error = signedIn() ? serverError(e) : e.message;
  } finally {
    if (my === seq) board.loading = false;
  }
}

// Signing in or out swaps the data: reload once the page has been opened at least once
// (before that, the page's own effect loads on open). A 401 anywhere signs out, which lands here.
// A module-level $effect needs a root: outside a component Svelte throws effect_orphan on import.
let seenSignedIn = null;
$effect.root(() => {
  $effect(() => {
    const now = server.signedIn;
    if (seenSignedIn === null) { seenSignedIn = now; return; }
    if (now === seenSignedIn) return;
    seenSignedIn = now;
    if (board.profileId) load(board.profileId, { force: true });
  });
});

const refresh = () => load(board.profileId, { quiet: true });

const boardKey = () => `banditur_xoghol_board:${board.profileId}`;
/** Keep the shown board valid: the current one, else the remembered one, else the first. */
function pickBoard() {
  const ok = (id) => board.boards.some((b) => b.id === id);
  if (ok(board.boardId)) return;
  const saved = ls.get(boardKey(), '');
  board.boardId = ok(saved) ? saved : sortedColumns(board.boards)[0]?.id || '';
}
export function selectBoard(id) {
  board.boardId = id;
  if (!isTemp(id)) ls.set(boardKey(), id);
}

function putTask(row, replaceId = row.id) {
  const i = board.tasks.findIndex((t) => t.id === replaceId);
  if (i >= 0) board.tasks[i] = row;
  else board.tasks.push(row);
}
function putColumn(row) {
  const i = board.columns.findIndex((c) => c.id === row.id);
  if (i >= 0) board.columns[i] = row;
  else board.columns.push(row);
}

/** The server keeps dense 0-based positions: after a move, renumber the lists the move touched
 *  from the order on screen, so they stay in step with the server's renumbering. */
function densifyColumn(columnId) {
  cardsIn(board.tasks, columnId).forEach((t, i) => { t.position = i; });
}
function densifyColumns(boardId) {
  sortedColumns(board.columns.filter((c) => c.board_id === boardId)).forEach((c, i) => { c.position = i; });
}

/** After a server save the answer has no start dates or amounts (the server cannot hold them):
 *  keep what the dialog sent on screen until the next reload. */
function keepLocal(row, fields) {
  row.start_date = fields.start_date ?? null;
  row.budget_cents = fields.budget_cents ?? null;
  row.spent_cents = fields.spent_cents ?? null;
  const byId = new Map((fields.checklist ?? []).map((x) => [String(x.id), x]));
  if (byId.size)
    row.checklist = row.checklist.map((i) => {
      const src = byId.get(String(i.id));
      return src ? { ...i, start_date: src.start_date ?? null, due_date: src.due_date ?? null, budget_cents: src.budget_cents ?? null, spent_cents: src.spent_cents ?? null } : i;
    });
}

/**
 * Run a save. A save that worked has already put its answer into the lists (`putTask`, `putRow`), so nothing is
 * read back. On failure restore the snapshot, explain, and re-read the board once the last save has ended.
 */
let failed = false;
async function write(run, snapshot) {
  pending++;
  try {
    return await run();
  } catch (e) {
    failed = true;
    if (snapshot) {
      board.tasks = snapshot.tasks;
      board.columns = snapshot.columns;
      board.boards = snapshot.boards;
      pickBoard();
    }
    if (signedIn() && e.status === 401) {
      // The session died: sign out (best-effort) and ask to sign in again; the effect reloads the local boards.
      await signOut().catch(() => {});
      toast(XOGHOL_SERVER.session_expired, 'error');
    } else {
      toast(signedIn() ? serverError(e) : e.message, 'error');
    }
    return null;
  } finally {
    pending--;
    if (!pending && failed) { failed = false; refresh(); }
  }
}
/**
 * What to put back if a save fails: the three lists as they are now. Rows that the change edits in place (`touched`
 * ids) are copied; every other row is shared, because nothing edits it, so a board of hundreds of cards is not
 * copied for each drag or tick.
 */
function snap(...touched) {
  const ids = new Set(touched);
  const keep = (list) => list.map((x) => (ids.has(x.id) ? clone(x) : x));
  return { tasks: keep(board.tasks), columns: keep(board.columns), boards: keep(board.boards) };
}

// ── Cards ──────────────────────────────────────────────────────────────────
/** `extra`: optional start_date / due_date for a card made from the Gantt view. */
export function addTask(columnId, title, extra = {}) {
  const text = title.trim();
  if (!text) return;
  const siblings = cardsIn(board.tasks, columnId);
  const position = positionAt(siblings, siblings.length) ?? siblings.length * 1024 + 1024;
  const request_id = uuid();
  const temp = {
    id: `tmp-${request_id}`, column_id: columnId, position, title: text, notes: '',
    checklist: [], start_date: extra.start_date || null, due_date: extra.due_date || null, label: null, revision: 0,
  };
  const before = snap();
  board.tasks.push(temp);
  if (signedIn()) {
    const col = board.columns.find((c) => c.id === columnId);
    return write(async () => {
      const row = await serverStore.createCard(col?.board_id, columnId, text, extra);
      row.start_date = extra.start_date || null; // not expressible: keep it on screen
      putTask(row, temp.id);
      return row;
    }, before);
  }
  return write(async () => {
    const row = await api('/api/tasks', {
      method: 'POST',
      body: { type: 'task', request_id, profile_id: board.profileId, column_id: columnId, title: text, position, ...(extra.start_date ? { start_date: extra.start_date } : {}), ...(extra.due_date ? { due_date: extra.due_date } : {}) },
    });
    putTask(row, temp.id);
    return row;
  }, before);
}

/** Drop/keyboard move of a card to `index` in `columnId`. */
export function moveTask(taskId, columnId, index) {
  if (isTemp(taskId)) return;
  const from = board.tasks.find((x) => x.id === taskId)?.column_id;
  const updates = planMove(board.tasks, taskId, columnId, index);
  const before = snap(...updates.map((u) => u.id));
  for (const u of updates) {
    const t = board.tasks.find((x) => x.id === u.id);
    if (t) Object.assign(t, { column_id: u.column_id, position: u.position });
  }
  if (signedIn()) {
    return write(async () => {
      const row = await serverStore.moveTask(taskId, columnId, index);
      // the server answer is authoritative for place and revision; local-only fields stay as they are
      const t = board.tasks.find((x) => x.id === taskId);
      if (t) Object.assign(t, { column_id: row.column_id, position: row.position, revision: row.revision });
      else putTask(row);
      if (from && from !== columnId) densifyColumn(from);
      densifyColumn(columnId);
      return row;
    }, before);
  }
  return write(async () => {
    for (const u of updates) {
      const row = await api('/api/tasks', {
        method: 'PATCH', query: { id: u.id },
        body: { column_id: u.column_id, position: u.position },
      });
      putTask(row);
    }
  }, before);
}

/** Tick or untick one checklist item (straight from the card). */
export function toggleItem(taskId, itemId, done) {
  if (isTemp(taskId)) return;
  const before = snap(taskId);
  const t = board.tasks.find((x) => x.id === taskId);
  const item = t?.checklist?.find((x) => x.id === itemId);
  if (!item) return;
  item.done = done;
  if (signedIn()) {
    return write(async () => {
      const row = await serverStore.tickItem(taskId, itemId, done);
      const live = board.tasks.find((x) => x.id === taskId);
      const liveItem = live?.checklist?.find((x) => x.id === itemId);
      if (liveItem) liveItem.done = row.done;
      return row;
    }, before);
  }
  return write(async () => {
    const row = await api('/api/tasks', {
      method: 'PATCH', query: { id: taskId }, body: { op: 'check', item_id: itemId, done },
    });
    putTask(row);
  }, before);
}

/**
 * Save the edit dialog. Sends the revision the dialog was opened with, so a
 * change someone else made meanwhile is not overwritten: that throws an Error
 * with status 409 (the board is re-read first, so the caller can show the
 * newer version and offer to save anyway). On the server `how.base` (the card as
 * opened) lets both people's changes stay when they touched different things, and
 * `how.overwrite` is "save anyway".
 */
export async function saveTask(taskId, fields, revision, how) {
  if (signedIn() && (fields.budget_cents != null || fields.spent_cents != null))
    localHint('money', XOGHOL_SERVER.local_money);
  pending++;
  try {
    const row = signedIn()
      ? await serverStore.saveTask(taskId, fields, revision, how)
      : await api('/api/tasks', { method: 'PATCH', query: { id: taskId }, body: { ...fields, revision } });
    if (signedIn()) keepLocal(row, fields); // the server answer has no start dates/amounts: keep them on screen
    putTask(row);
    return row;
  } catch (e) {
    if (signedIn()) {
      if (e.status === 401) {
        await signOut().catch(() => {});
        toast(XOGHOL_SERVER.session_expired, 'error');
        throw e;
      }
      if (e.status === 409 || e.status === 404) await load(board.profileId, { quiet: true, force: true });
      throw Object.assign(new Error(serverError(e)), { status: e.status });
    }
    if (e.status === 409 || e.status === 404) await load(board.profileId, { quiet: true, force: true });
    throw e;
  } finally {
    pending--;
  }
}

/**
 * Set a card's dates from the Gantt view (drag or placing it). Saved at once,
 * without a revision check: dates are all the drag changes. The server keeps the due date
 * only; the start date stays on screen while signed in and is lost on reload.
 */
export function setDates(taskId, { start_date, due_date }) {
  if (isTemp(taskId)) return;
  const t = board.tasks.find((x) => x.id === taskId);
  if (!t || (t.start_date === start_date && t.due_date === due_date)) return;
  const before = snap(taskId);
  Object.assign(t, { start_date, due_date });
  if (signedIn()) {
    const start = t.start_date;
    if (start) localHint('start', XOGHOL_SERVER.local_start);
    return write(async () => {
      const row = await serverStore.setDueDate(taskId, due_date, t.revision);
      // the server does not touch the checklist or the amounts, and cannot hold the start date:
      // keep them as they are on screen
      row.start_date = start;
      row.budget_cents = t.budget_cents ?? null;
      row.spent_cents = t.spent_cents ?? null;
      row.checklist = t.checklist;
      putTask(row);
      return row;
    }, before);
  }
  return write(async () => {
    putTask(await api('/api/tasks', { method: 'PATCH', query: { id: taskId }, body: { start_date, due_date } }));
  }, before);
}

/** Add a checklist step (with dates, for the Gantt view's sub-timeline) to a card. */
export function addStep(taskId, text, { start_date = null, due_date = null } = {}) {
  const t = board.tasks.find((x) => x.id === taskId);
  const clean = String(text || '').trim();
  if (!t || isTemp(taskId) || !clean) return;
  if ((t.checklist || []).length >= TASK_LIMITS.items) { toast(`Massimu ${TASK_LIMITS.items} punt.`, 'error'); return; }
  const before = snap(taskId);
  const localId = itemId();
  t.checklist = [...(t.checklist || []), { id: localId, text: clean, done: false, ...(start_date ? { start_date } : {}), ...(due_date ? { due_date } : {}) }];
  if (signedIn()) {
    return write(async () => {
      const item = await serverStore.addStep(taskId, clean);
      const live = board.tasks.find((x) => x.id === taskId);
      const i = live?.checklist?.findIndex((x) => x.id === localId);
      if (i >= 0) live.checklist[i] = { id: item.id, text: item.text, done: item.done, start_date, due_date }; // dates stay local
      return item;
    }, before);
  }
  const checklist = t.checklist.map((x) => ({ ...x }));
  return write(async () => {
    putTask(await api('/api/tasks', { method: 'PATCH', query: { id: taskId }, body: { checklist } }));
  }, before);
}

/** Set the dates of one checklist step (dragged in the Gantt view's sub-timeline). Saved at once.
 *  Step dates have no server field: signed in they stay on screen and are lost on reload. */
export function setStepDates(taskId, itemId, { start_date, due_date }) {
  if (isTemp(taskId)) return;
  const t = board.tasks.find((x) => x.id === taskId);
  const item = t?.checklist?.find((x) => x.id === itemId);
  if (!item || (item.start_date === start_date && item.due_date === due_date)) return;
  if (signedIn()) {
    localHint('step', XOGHOL_SERVER.local_step);
    Object.assign(item, { start_date, due_date });
    return null;
  }
  const before = snap(taskId);
  Object.assign(item, { start_date, due_date });
  const checklist = t.checklist.map((x) => ({ ...x }));
  return write(async () => {
    putTask(await api('/api/tasks', { method: 'PATCH', query: { id: taskId }, body: { checklist } }));
  }, before);
}

export function deleteTask(taskId) {
  const before = snap();
  board.tasks = board.tasks.filter((t) => t.id !== taskId);
  return write(() => (signedIn() ? serverStore.deleteTask(taskId) : api('/api/tasks', { method: 'DELETE', query: { id: taskId } })), before);
}

// ── Columns and boards (same shape: title + position) ──────────────────────
const LISTS = { column: 'columns', board: 'boards' };

function putRow(type, row) {
  const list = board[LISTS[type]];
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
}

/** Add a column to the board on screen. */
export function addColumn(title) {
  const text = title.trim();
  const boardId = board.boardId;
  if (!text || !boardId || isTemp(boardId)) return;
  const cols = sortedColumns(board.columns.filter((c) => c.board_id === boardId));
  const position = positionAt(cols, cols.length) ?? cols.length * 1024 + 1024;
  const request_id = uuid();
  const before = snap();
  const temp = { id: `tmp-${request_id}`, board_id: boardId, title: text, position, revision: 0 };
  board.columns.push(temp);
  if (signedIn()) {
    return write(async () => {
      const row = await serverStore.createColumn(boardId, text);
      board.columns = board.columns.filter((c) => c.id !== temp.id);
      putRow('column', row);
      densifyColumns(boardId);
    }, before);
  }
  return write(async () => {
    const row = await api('/api/tasks', {
      method: 'POST', body: { type: 'column', request_id, profile_id: board.profileId, board_id: boardId, title: text, position },
    });
    board.columns = board.columns.filter((c) => c.id !== temp.id);
    putRow('column', row);
  }, before);
}

/** Create a board (it comes back with its starting columns) and show it. */
export function addBoard(title) {
  const text = title.trim();
  if (!text) return;
  const boards = sortedColumns(board.boards);
  const position = positionAt(boards, boards.length) ?? boards.length * 1024 + 1024;
  const request_id = uuid();
  const before = snap();
  const temp = { id: `tmp-${request_id}`, title: text, position, revision: 0 };
  board.boards.push(temp);
  selectBoard(temp.id);
  if (signedIn()) {
    return write(async () => {
      const { columns = [], ...row } = await serverStore.createBoard(text);
      board.boards = board.boards.filter((b) => b.id !== temp.id);
      row.position = board.boards.length; // the server lists boards oldest first: the new one is last
      putRow('board', row);
      for (const c of columns) putRow('column', c);
      if (board.boardId === temp.id) selectBoard(row.id);
    }, before);
  }
  return write(async () => {
    const { columns = [], ...row } = await api('/api/tasks', {
      method: 'POST', body: { type: 'board', request_id, profile_id: board.profileId, title: text, position },
    });
    board.boards = board.boards.filter((b) => b.id !== temp.id);
    putRow('board', row);
    for (const c of columns) putRow('column', c);
    if (board.boardId === temp.id) selectBoard(row.id);
  }, before);
}

export function rename(type, id, title) {
  const text = title.trim();
  const row = board[LISTS[type]].find((x) => x.id === id);
  if (!text || !row || row.title === text || isTemp(id)) return;
  const before = snap(id);
  row.title = text;
  if (signedIn()) {
    return write(async () => {
      const out = type === 'column'
        ? await serverStore.renameColumn(id, row.board_id, text, row.revision)
        : await serverStore.renameBoard(id, text, row.revision);
      putRow(type, type === 'column' ? out : { ...out, position: row.position }); // boards have no server position
    }, before);
  }
  return write(async () => {
    putRow(type, await api('/api/tasks', { method: 'PATCH', query: { type, id }, body: { title: text } }));
  }, before);
}

/** Move a column (within its board) or a board one place left (-1) or right (+1).
 *  Boards cannot be reordered on the server (it lists them oldest first): a board shift is a no-op
 *  while signed in. */
export function shift(type, id, dir) {
  const all = board[LISTS[type]];
  const me = all.find((x) => x.id === id);
  if (!me || isTemp(id)) return;
  if (type === 'board' && signedIn()) return;
  const list = sortedColumns(type === 'column' ? all.filter((c) => c.board_id === me.board_id) : all);
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  if (type === 'column' && signedIn()) {
    const before = snap(id);
    return write(async () => {
      const row = await serverStore.moveColumn(id, me.board_id, j);
      putRow('column', row);
      densifyColumns(me.board_id);
    }, before);
  }
  const others = list.filter((x) => x.id !== id);
  const position = positionAt(others, j);
  const plan = position === null
    ? (() => { const order = [...others]; order.splice(j, 0, me); return order.map((x, k) => ({ id: x.id, position: (k + 1) * 1024 })); })()
    : [{ id, position }];
  const before = snap(...plan.map((u) => u.id));
  for (const u of plan) all.find((x) => x.id === u.id).position = u.position;
  return write(async () => {
    for (const u of plan)
      putRow(type, await api('/api/tasks', { method: 'PATCH', query: { type, id: u.id }, body: { position: u.position } }));
  }, before);
}

export function deleteColumn(columnId) {
  const before = snap();
  board.columns = board.columns.filter((c) => c.id !== columnId);
  return write(() => (signedIn()
    ? serverStore.deleteColumn(columnId)
    : api('/api/tasks', { method: 'DELETE', query: { type: 'column', id: columnId } })), before);
}

/** Delete a board with its columns and cards, then show its neighbour. */
export function deleteBoard(boardId) {
  const before = snap();
  const order = sortedColumns(board.boards);
  const i = order.findIndex((b) => b.id === boardId);
  const cols = new Set(board.columns.filter((c) => c.board_id === boardId).map((c) => c.id));
  board.tasks = board.tasks.filter((t) => !cols.has(t.column_id));
  board.columns = board.columns.filter((c) => c.board_id !== boardId);
  board.boards = board.boards.filter((b) => b.id !== boardId);
  if (board.boardId === boardId) selectBoard((order[i + 1] || order[i - 1])?.id || '');
  return write(() => (signedIn()
    ? serverStore.deleteBoard(boardId)
    : api('/api/tasks', { method: 'DELETE', query: { type: 'board', id: boardId } })), before);
}
