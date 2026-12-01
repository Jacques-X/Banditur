// Thin wrappers around the Tauri APIs. Outside Tauri (a plain browser, e.g.
// `npm run dev` + http://127.0.0.1:5173/?mock) the calls go to the dev mock in
// lib/mock.js instead, so every screen can be opened and checked in a browser.

import { invoke as tInvoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen as tListen } from '@tauri-apps/api/event';
import { open as tOpen, save as tSave } from '@tauri-apps/plugin-dialog';
import { openPath as tOpenPath, openUrl as tOpenUrl } from '@tauri-apps/plugin-opener';
import { getVersion as tGetVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { baseName } from '../ui.js';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let mock = null;
/** Installed by lib/mock.js in dev builds only. */
export function setMock(m) { mock = m; }
export const isMock = () => !!mock;

export async function invoke(cmd, args, options) {
  if (isTauri) return tInvoke(cmd, args, options);
  if (mock) return mock.invoke(cmd, args);
  throw new Error(`"${cmd}" jaħdem biss fl-app tal-Banditur.`);
}

/** listen(event, handler) → Promise<unlisten> */
export async function listen(event, handler) {
  if (isTauri) return tListen(event, handler);
  if (mock) return mock.listen(event, handler);
  return () => {};
}

/**
 * Let the webview read a folder (or one file) the user chose, before the interface shows its contents through the
 * asset protocol (`fileSrc`). Command `allow_folder(path)` → null. Never throws: an old core has no such command,
 * and on a Mac the scope is already wide.
 */
export async function allowFolder(path) {
  if (!path || typeof path !== 'string') return;
  try { await invoke('allow_folder', { path }); } catch { /* old core or already allowed */ }
}

export const fileSrc = path => (isTauri ? convertFileSrc(path) : (mock?.fileSrc?.(path) ?? path));

export async function openDialog(opts) {
  if (isTauri) return tOpen(opts);
  return mock?.openDialog?.(opts) ?? null;
}
export async function saveDialog(opts) {
  if (isTauri) return tSave(opts);
  return mock?.saveDialog?.(opts) ?? null;
}
export async function openPath(path) {
  if (isTauri) return tOpenPath(path);
  console.info('[mock] openPath', path);
}
export async function openUrl(url) {
  if (isTauri) return tOpenUrl(url);
  window.open(url, '_blank', 'noopener');
}
export async function getVersion() {
  if (isTauri) return tGetVersion();
  return mock ? '2.3.1' : '0.0.0';
}

/**
 * Tell the user a long job ended while they were in another app: a macOS notification and a dock bounce.
 * Nothing happens when Banditur is in front (the toast is enough) or outside Tauri.
 */
export async function notify(title, body = '') {
  if (!isTauri) { if (mock) console.info('[mock] notify', title, body); return; }
  try {
    const w = getCurrentWindow();
    if (await w.isFocused()) return;
    const n = await import('@tauri-apps/plugin-notification');
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === 'granted';
    if (ok) n.sendNotification({ title, body });
    await w.requestUserAttention(2); // informational: one dock bounce
  } catch { /* notifications are a convenience */ }
}

/** Native file drag & drop over the window: handler({ type, paths }). */
export function onDragDrop(handler) {
  if (!isTauri) return () => {};
  let un = () => {};
  try {
    getCurrentWindow().onDragDropEvent(e => handler(e.payload)).then(u => { un = u; }).catch(() => {});
  } catch { /* not available */ }
  return () => un();
}

/** Ask before the window closes while `busy()` is true. */
export function guardClose(busy, ask) {
  if (!isTauri) return;
  try {
    const win = getCurrentWindow();
    win.onCloseRequested(async ev => {
      if (!busy()) return;
      ev.preventDefault();
      if (await ask()) await win.destroy();
    }).catch(() => {});
  } catch { /* not available */ }
}

/** Read a local file (picked or dropped) into a File object. */
export async function fileFromPath(path, type = '') {
  const res = await fetch(fileSrc(path));
  if (!res.ok) throw new Error(`Ma stajtx naqra ${baseName(path)}`);
  const blob = await res.blob();
  return new File([blob], baseName(path), { type: type || blob.type });
}

export { baseName };
