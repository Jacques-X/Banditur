// The downloadable models on this Mac (Maltese Whisper, Awdjo's RE-USE): is each downloaded, download, remove.
// One shared state for Traskrittura, the Awdjo screen and Settings → Komponenti. The files and the downloads are
// native (src-tauri/src/models.rs: GitHub release `models-v1`, checked by size and SHA-256); pure helpers: models.js.
import { invoke, listen } from './tauri.js';
import { friendlyError } from '../strings.js';
import { MALTESE, NEMOTRON, applyStatus, blankModel, mb } from './models.js';

export { MALTESE, NEMOTRON, mb };

export const models = $state({ [MALTESE]: blankModel(), [NEMOTRON]: blankModel() });
export const malteseModel = models[MALTESE];
export const awdjoModel = models[NEMOTRON];

export async function refreshModels() {
  listenOnce();
  try {
    const patch = applyStatus(await invoke('model_status'));
    for (const [id, p] of Object.entries(patch)) Object.assign(models[id], p);
  } catch {
    for (const m of Object.values(models)) m.known = true;
  }
}

let listening = false;
function listenOnce() {
  if (listening) return;
  listening = true;
  listen('model-download', (e) => {
    const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
    if (d?.type === 'progress' && models[d.id]) models[d.id].pct = Math.round(d.value);
  });
}

/** Download a model. Resolves true when it is installed, false (with `models[id].error`) when not. */
export async function downloadModel(id) {
  const m = models[id];
  if (!m || m.downloading) return false;
  listenOnce();
  Object.assign(m, { downloading: true, pct: 0, error: '' });
  try {
    await invoke('model_download', { id });
    m.downloading = false;
    await refreshModels();
    return m.installed;
  } catch (e) {
    m.error = friendlyError(String(e?.message || e));
    return false;
  } finally {
    m.downloading = false;
  }
}

export async function removeModel(id) {
  const m = models[id];
  if (!m) return false;
  try {
    await invoke('model_remove', { id });
    await refreshModels();
    return true;
  } catch (e) {
    m.error = friendlyError(String(e?.message || e));
    return false;
  }
}

// Names the Awdjo screen already used.
export const refreshAwdjoModel = refreshModels;
export const downloadAwdjoModel = () => downloadModel(NEMOTRON);
export const removeAwdjoModel = () => removeModel(NEMOTRON);
