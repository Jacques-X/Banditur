// Ritratti album cover: the fixed PNG overlay (kept by Rust in <app data>/album-cover/overlay.png) and the text style
// (localStorage `banditur_album_text`). Shared by Settings → Watermarks (where it is chosen) and the cover editor.

import { invoke, openDialog, fileSrc } from '../../lib/tauri.js';
import { ls, toast } from '../../lib/app.svelte.js';
import { cleanTextStyle, TEXT_STYLE_KEY } from './cover.js';

export const album = $state({
  loaded: false,
  path: '',          // the overlay in the app data folder, '' when none
  url: '',           // an object URL of its bytes, for thumbnails
  style: cleanTextStyle(ls.object(TEXT_STYLE_KEY)),
  busy: false,
});
let blob = null;

function forget() {
  if (album.url) URL.revokeObjectURL(album.url);
  album.url = '';
  blob = null;
}
async function read(path) {
  forget();
  const res = await fetch(fileSrc(path), { cache: 'no-store' });
  if (!res.ok) throw new Error('overlay');
  blob = await res.blob();
  album.url = URL.createObjectURL(blob);
}

/** Look for the overlay (Rust → path) and read it. */
export async function refreshOverlay() {
  try {
    const path = await invoke('album_overlay_get');
    if (path) { await read(path); album.path = path; } else { forget(); album.path = ''; }
  } catch {
    forget();
    album.path = '';
  }
  album.loaded = true;
}

/** "Agħżel overlay…": a PNG from anywhere, checked and copied by Rust. */
export async function pickOverlay() {
  const src = await openDialog({ multiple: false, directory: false, filters: [{ name: 'PNG', extensions: ['png'] }] });
  if (!src || Array.isArray(src)) return;
  album.busy = true;
  try {
    album.path = await invoke('album_overlay_set', { src });
    await read(album.path);
    toast('L-overlay tal-album cover tbiddel.', 'ok');
  } catch (e) {
    toast(String(e), 'error');
  }
  album.busy = false;
}

export async function removeOverlay() {
  album.busy = true;
  try {
    await invoke('album_overlay_clear');
    forget();
    album.path = '';
  } catch (e) {
    toast(String(e), 'error');
  }
  album.busy = false;
}

/** The overlay as something the canvas can draw (null when there is none). Never taints the canvas: it is read from bytes. */
export async function overlayImage() {
  if (!blob) return null;
  try { return await createImageBitmap(blob); } catch { /* e.g. an SVG in the dev mock */ }
  return new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = album.url; });
}

export function setStyle(patch) {
  album.style = cleanTextStyle({ ...album.style, ...patch });
  ls.set(TEXT_STYLE_KEY, JSON.stringify(album.style));
}
