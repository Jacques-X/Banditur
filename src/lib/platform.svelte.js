// The platform, loaded once at start-up (main.js awaits loadPlatform() before the first paint, so every
// label is right from the start). Command: `app_platform` → { id: "macos-aarch64" | "windows-x86_64" |
// "linux-x86_64", os: "macos" | "windows" | "linux" }; an old core has no such command and counts as macOS.
// Pure helpers (modKey, keys, fileManager…): platform.js.
import { invoke } from './tauri.js';
import { applyOS, getOS, parsePlatform, setOS } from './platform.js';

export const platform = $state({ id: 'macos-aarch64', os: 'macos', loaded: false });

export const isWindows = () => platform.os === 'windows';
export const isMac = () => platform.os === 'macos';

let once = null;
export function loadPlatform() {
  once ??= (async () => {
    let info = null;
    try { info = await invoke('app_platform'); } catch { /* old core: macOS */ }
    const os = parsePlatform(info);
    setOS(os);
    platform.os = getOS();
    platform.id = String(info?.id || (os === 'windows' ? 'windows-x86_64' : os === 'linux' ? 'linux-x86_64' : 'macos-aarch64'));
    platform.loaded = true;
    applyOS();
  })();
  return once;
}
