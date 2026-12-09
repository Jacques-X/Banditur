// Isfond (Studio → Isfond): the pure rules. The screen is views/Isfond.svelte; the work is sidecar/cutout.py
// (src-tauri/src/cutout.rs checks the request). Which photos fit, which file a cut-out is saved to, the dust
// amount, and how the list of photos moves.

import { sepOf } from '../../lib/paths.js';

/** Photos the engine can read; RAW files go through Album first. Keep in step with INPUT_EXT in cutout.rs. */
export const EXT = ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'bmp'];
export const SUFFIX = ' (bla isfond)';
export const DEFAULT_DUST = 60;

export const baseOf = (p) => { const s = String(p ?? ''); return s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1); };
export const dirOf = (p) => { const s = String(p ?? ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i < 0 ? '' : s.slice(0, i); };
export const extOf = (p) => { const n = baseOf(p); const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
export const stemOf = (p) => { const n = baseOf(p); const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };
export const isSupported = (path) => EXT.includes(extOf(path));

/** 0–100 from the slider (anything else → the default); the engine wants 0–1. */
export const clampDust = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : DEFAULT_DUST; };
export const dustFraction = (pct) => clampDust(pct) / 100;

/** The first `count` names to try, in order: `name (bla isfond).png`, `name (bla isfond) 2.png`, … next to the original. */
export function outputCandidates(path, count = 20) {
  const dir = dirOf(path);
  const stem = stemOf(path) + SUFFIX;
  const sep = sepOf(path);   // the separator the original path uses, so Windows paths stay Windows paths
  return Array.from({ length: count }, (_, i) => `${dir ? dir + sep : ''}${stem}${i > 0 ? ' ' + (i + 1) : ''}.png`);
}

/** The first candidate that is not taken. `taken(paths) → Promise<boolean[]>` (the native `awdjo_taken`). Throws 'too-many' when 200 are all taken. */
export async function freeOutput(path, taken) {
  for (let round = 0; round < 10; round++) {
    const all = outputCandidates(path, 20 * (round + 1)).slice(20 * round);
    const used = await taken(all);
    const i = used.findIndex((u) => !u);
    if (i >= 0) return all[i];
  }
  throw new Error('too-many');
}

// ── The list ─────────────────────────────────────────────────────────────────
// item: { id, path, name, state: 'wait' | 'run' | 'done' | 'error' | 'cancelled', pct, status, preview?, output?, error?, subjectOnly? }
//   preview: { path, dust (0-100 it was made with), subjectOnly } — the small picture on screen
//   state is about saving: 'wait' = not saved yet, 'done' = saved to `output`.

export const makeItem = (path, id) => ({ id, path, name: baseOf(path), state: 'wait', pct: 0, status: '' });

/** Add photos that fit (supported kind, not already in the list). → { list, added, rejected } */
export function addFiles(list, paths, newId) {
  const out = [...list];
  let added = 0;
  const rejected = [];
  for (const p of paths) {
    if (!p) continue;
    if (!isSupported(p)) { rejected.push(baseOf(p)); continue; }
    if (out.some((q) => q.path === p)) continue;
    out.push(makeItem(p, newId()));
    added++;
  }
  return { list: out, added, rejected };
}

/** Take out one item (never one being saved). */
export const removeItem = (list, id) => list.filter((q) => q.id !== id || q.state === 'run');
/** The item to show after `id` was removed: the one that took its place, else the last, else null. */
export function afterRemoval(list, id, selected) {
  if (selected !== id) return selected;
  const i = list.findIndex((q) => q.id === id);
  const rest = list.filter((q) => q.id !== id);
  return (rest[i] ?? rest[rest.length - 1])?.id ?? null;
}
export const needsSave = (q) => q.state === 'wait' || q.state === 'error' || q.state === 'cancelled';
/** A preview is current when it was made for this dust amount. */
export const previewIsCurrent = (q, dust) => !!q.preview && q.preview.dust === clampDust(dust);

export function counts(list) {
  const c = { wait: 0, run: 0, done: 0, error: 0, cancelled: 0 };
  for (const q of list) c[q.state]++;
  return c;
}
