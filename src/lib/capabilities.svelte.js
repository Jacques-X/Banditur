// The engine's capabilities (asr backend, device, Awdjo, behind-speaker captions), loaded at start-up and again
// after an engine install or update. `caps.value` is null while unknown (no engine installed, old core).
import { invoke } from './tauri.js';
import { awdjoAvailable, matteAvailable, parseCapabilities } from './capabilities.js';

export const caps = $state({ value: null, loaded: false });

export const awdjoOk = () => awdjoAvailable(caps.value);
export const matteOk = () => matteAvailable(caps.value);

let inflight = null;
/** Ask the engine again (cached by the core per engine version). Never throws. */
export function refreshCapabilities() {
  inflight ??= (async () => {
    try { caps.value = parseCapabilities(await invoke('engine_capabilities')); } catch { caps.value = null; }
    caps.loaded = true;
  })().finally(() => { inflight = null; });
  return inflight;
}
