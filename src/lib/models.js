// Pure helpers for the downloadable models (lib/models.svelte.js holds the state; the Rust side is src-tauri/src/models.rs).
import { MD } from '../strings.js';

// The state is kept by role: MALTESE = the transcription model, NEMOTRON = Awdjo's. The core lists only this
// platform's models, under their own ids ('maltese-whisper' / 'nemotron-reuse' on a Mac, 'maltese-whisper-ct2' /
// 'nemotron-reuse-onnx' on Windows); `roleOf` maps either to its role and the state keeps the real id in `id`.
export const MALTESE = 'maltese-whisper';
export const NEMOTRON = 'nemotron-reuse';

/** A model id from the core → its role (MALTESE | NEMOTRON), or null for an unknown model. */
export function roleOf(id) {
  const s = String(id ?? '');
  if (s === MALTESE || s.startsWith(`${MALTESE}-`)) return MALTESE;
  if (s === NEMOTRON || s.startsWith(`${NEMOTRON}-`)) return NEMOTRON;
  return null;
}

/** A fresh state object for one model. */
export const blankModel = () => ({ id: '', known: false, installed: false, elsewhere: false, published: true, bytes: 0, dir: '', label: '', downloading: false, pct: 0, error: '' });

export const mb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1048576)} MB`);

/** unknown | downloading | installed | elsewhere | unpublished | missing */
export function modelState(m) {
  if (!m?.known) return 'unknown';
  if (m.downloading) return 'downloading';
  if (m.installed) return 'installed';
  if (m.elsewhere) return 'elsewhere';
  if (m.published === false) return 'unpublished';
  return 'missing';
}

/** The status cell of Settings → Komponenti. */
export function modelText(m) {
  switch (modelState(m)) {
    case 'downloading': return `${MD.downloading} ${Math.round(m.pct || 0)}%`;
    case 'installed': return MD.installed(mb(m.bytes || 0));
    case 'elsewhere': return MD.elsewhere;
    case 'unpublished': return MD.unpublished;
    case 'missing': return MD.missing;
    default: return '—';
  }
}

/** Which button the row shows: 'download' | 'remove' | null. A local copy has none (it is not ours to remove). */
export function modelAction(m) {
  switch (modelState(m)) {
    case 'installed': return 'remove';
    case 'missing': return 'download';
    default: return null;
  }
}

/** Traskrittura: Maltese transcription cannot start (no downloaded model and no other copy). */
export const malteseMissing = (m) => modelState(m) === 'missing' || modelState(m) === 'unpublished';

/** `model_status` (an array) → { role: patch } for the state object; unknown ids are ignored. */
export function applyStatus(list) {
  const out = {};
  for (const s of Array.isArray(list) ? list : []) {
    const role = roleOf(s?.id);
    if (!role) continue;
    out[role] = {
      id: String(s.id),
      known: true, installed: !!s.installed, elsewhere: !!s.elsewhere, published: s.published !== false,
      bytes: Number(s.bytes) || 0, dir: String(s.dir || ''), label: String(s.label || ''),
    };
  }
  return out;
}
