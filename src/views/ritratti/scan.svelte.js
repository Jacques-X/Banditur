// Ritratti culling state: the scan of the chosen folder (`scan_photos`, events `photo-scan` / `photo-scan-done`)
// and the user's choices for it (keep / reject, own brightness), saved per folder in the app data folder
// (`cull_load` / `cull_save`, never the photographer's folder). The decisions themselves are pure: cull.js.

import { invoke, listen } from '../../lib/tauri.js';
import { applyEdit, parseEdits, serializeEdits, emptyEdits, setCover } from './cull.js';

class Scan {
  dir = $state('');      // reactive: the screen compares it with the chosen folder
  source = $state('');
  id = $state('');
  running = $state(false);
  done = $state(false); // finished without being cancelled: the decisions can be trusted for a run
  cancelled = $state(false);
  error = $state('');
  total = $state(0);
  count = $state(0);
  items = $state.raw([]);
  edits = $state.raw(emptyEdits());
  epoch = $state(0);     // grows when the scan is forgotten, so the screen scans its folder again
}
export const scan = new Scan();

let wired = false;
let buffer = [];
let flushTimer = 0;
let active = null; // the promise of the running scan_photos call
let history = [];
let saveTimer = 0;
let wantDir = '';

function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  if (buffer.length) { scan.items = scan.items.concat(buffer); buffer = []; }
}
function wire() {
  if (wired) return;
  wired = true;
  // Many photos arrive per second: collect them and update the screen a few times a second.
  listen('photo-scan', (e) => {
    const p = e.payload;
    if (p.id !== scan.id) return;
    scan.total = p.total;
    buffer.push(p.item);
    scan.count = scan.items.length + buffer.length;
    if (!flushTimer) flushTimer = setTimeout(flush, 150);
  });
  listen('photo-scan-done', (e) => {
    if (e.payload.id !== scan.id) return;
    flush();
    scan.cancelled = !!e.payload.cancelled;
    scan.done = !e.payload.cancelled;
    scan.running = false;
  });
  if (typeof addEventListener === 'function') addEventListener('pagehide', saveNow);
}

/** Forget the scan (another folder was chosen, or Biddel). */
export function resetScan() {
  stopScan();
  saveNow();
  Object.assign(scan, { dir: '', source: '', id: '', running: false, done: false, cancelled: false, error: '', total: 0, count: 0, items: [], edits: emptyEdits() });
  buffer = [];
  history = [];
  scan.epoch++;
}

/** Scan `dir` unless that is already scanned (or being scanned) for `source`; a failed scan is tried again. */
export async function ensureScan(dir, source) {
  wire();
  if (!dir || !source) return;
  if (scan.dir === dir && scan.source === source && !scan.error && !scan.cancelled) return;
  await stopScan();
  saveNow();
  buffer = [];
  history = [];
  const id = `scan-${crypto.randomUUID()}`;
  Object.assign(scan, { dir, source, id, running: true, done: false, cancelled: false, error: '', total: 0, count: 0, items: [], edits: emptyEdits() });
  wantDir = dir;
  try {
    const saved = await invoke('cull_load', { dir });
    if (scan.id === id && saved) scan.edits = parseEdits(saved);
  } catch { /* no saved choices */ }
  if (scan.id !== id) return;
  active = invoke('scan_photos', { inputDir: dir, source, jobId: id })
    .catch((e) => {
      if (scan.id !== id) return;
      flush();
      scan.error = String(e);
      scan.running = false;
    })
    .finally(() => {
      if (scan.id === id && scan.running) { flush(); scan.running = false; }
      active = null;
    });
}

/** Stop a running scan and wait until the native side let go of the photo lane (a run cannot start before that). */
export async function stopScan() {
  if (!scan.running || !active) return;
  const wait = active;
  try { await invoke('cancel_photo_job', { id: scan.id }); } catch { /* it just ended */ }
  await wait;
}

// ── the user's choices ──────────────────────────────────────────────────────
/** Remember the current choices so ⌘Z can bring them back (call before a discrete change). */
export function checkpoint() {
  if (history.at(-1) === scan.edits) return;
  history.push(scan.edits);
  if (history.length > 100) history.shift();
}
/** Change choices for some photos (names). action: { manual?, gamma?, warm?, contrast? } as in cull.js applyEdit. */
export function edit(names, action) {
  if (!names.length) return;
  scan.edits = applyEdit(scan.edits, names, action);
  saveSoon();
}
/** Remember the album cover's settings for this folder (null = no cover). Not part of ⌘Z. */
export function saveCover(cover) {
  scan.edits = setCover(scan.edits, cover);
  saveSoon();
}
export function undo() {
  const before = history.pop();
  if (!before) return false;
  scan.edits = { ...before, cover: scan.edits.cover ?? null }; // the cover is not undone with brightness and keep/reject
  saveSoon();
  return true;
}
export const canUndo = () => history.length > 0;

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}
function saveNow() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  const dir = scan.dir || wantDir;
  if (!dir) return;
  invoke('cull_save', { dir, json: serializeEdits(scan.edits) }).catch(() => {});
}

// ── the rebuildable photo cache (thumbnails, loupe previews, measurements; app cache folder) ──
export const photoCache = $state({ bytes: 0, files: 0, limit: 0, loaded: false, busy: false });
export async function refreshPhotoCache() {
  try { Object.assign(photoCache, await invoke('photo_cache_info'), { loaded: true }); } catch { photoCache.loaded = true; }
}
/** Delete the cache and scan the open folder again (the grid showed the deleted thumbnails). Returns the bytes freed, or -1 when refused. */
export async function clearPhotoCache() {
  photoCache.busy = true;
  try {
    await stopScan();
    const freed = await invoke('photo_cache_clear');
    resetScan();
    await refreshPhotoCache();
    return freed;
  } catch { return -1; } finally { photoCache.busy = false; }
}
