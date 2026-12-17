// Installed watermark packs (see src-tauri/src/wm_pack.rs). A selection is
// "<pack-id>/<watermark-id>" and is remembered on this computer.
//
// While signed in to the own server the packs shown are the server's
// (/v1/admin/watermark-packs: zip uploads with a manifest name + whole-number version);
// the local .bwpack packs stay on disk untouched and are what the screen uses when signed out.

import { invoke, fileSrc } from '../../lib/tauri.js';
import { ls, toast, confirm } from '../../lib/app.svelte.js';
import { WM, PACKS_SERVER, serverError } from '../../strings.js';
import { server } from '../../lib/server/session.svelte.js';
import { ONE_SHOT_MAX_BYTES } from '../../lib/server/uploads.js';
import { listPacks, uploadPack, packBytes, deletePack } from './server-packs.js';

const KEY = 'banditur_watermark';
export const marks = $state({ packs: [], selected: ls.get(KEY, ''), loaded: false });

export async function refreshPacks() {
  try {
    marks.packs = (await invoke('list_watermark_packs')) || [];
    const values = marks.packs.flatMap(p => p.watermarks.map(w => `${p.id}/${w.id}`));
    if (!values.includes(marks.selected)) marks.selected = values[0] || '';
  } catch (e) {
    console.error('list_watermark_packs failed:', e);
    toast(WM.load_failed, 'warn');
  }
  marks.loaded = true;
}

export function select(value) {
  marks.selected = value;
  ls.set(KEY, value);
}

export const markCount = () => marks.packs.reduce((n, p) => n + p.watermarks.length, 0);

// ── Server packs (signed in) ─────────────────────────────────────────────────────────────────
export const srvPacks = $state({ packs: [], loaded: false, busy: false, error: '' });

export async function refreshServerPacks() {
  srvPacks.busy = true;
  try {
    srvPacks.packs = await listPacks();
    srvPacks.error = '';
  } catch (e) {
    srvPacks.error = serverError(e);
  }
  srvPacks.loaded = true;
  srvPacks.busy = false;
}

/** Pick a zip and upload it as a pack: a FRESH Idempotency-Key per upload (uploadPack's job);
 *  a 409 version conflict names the stored pack's version in Maltese. The server takes a pack
 *  in one request only up to 90 MB (spec 2.8); above that it would need the parts protocol
 *  there, which does not exist yet — the app refuses with a message. */
export async function uploadServerPack(path) {
  srvPacks.busy = true;
  try {
    const bytes = await (await fetch(fileSrc(path))).arrayBuffer();
    const zip = new Blob([bytes], { type: 'application/zip' });
    if (zip.size > ONE_SHOT_MAX_BYTES) {
      toast(PACKS_SERVER.pack_too_large, 'warn');
      return null;
    }
    const pack = await uploadPack(zip, 'pack.zip');
    toast(PACKS_SERVER.uploaded(pack?.name ?? ''), 'ok');
    await refreshServerPacks();
    return pack;
  } catch (e) {
    if (e.status === 409 && e.current) toast(PACKS_SERVER.version_conflict(e.current.name ?? '', e.current.version ?? '?'), 'warn');
    else toast(serverError(e), 'error');
    return null;
  } finally {
    srvPacks.busy = false;
  }
}

/** Download the pack's zip and hand it to the browser's download (blob + anchor). */
export async function downloadServerPack(p) {
  srvPacks.busy = p.id;
  try {
    const bytes = await packBytes(p);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.name}-v${p.version}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(PACKS_SERVER.downloaded(p.name ?? ''), 'ok');
  } catch (e) {
    toast(serverError(e), 'error');
  } finally {
    srvPacks.busy = '';
  }
}

export async function deleteServerPack(p) {
  if (!await confirm(PACKS_SERVER.confirm_delete(p.name ?? ''), { yes: 'Ħassar', no: 'Żomm', danger: true })) return;
  try {
    await deletePack(p.id);
    toast(PACKS_SERVER.deleted(p.name ?? ''), 'ok');
    await refreshServerPacks();
  } catch (e) {
    toast(serverError(e), 'error');
  }
}
