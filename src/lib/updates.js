// Pure helpers for the in-app update (lib/updates.svelte.js holds the state, views/Settings.svelte the card).
// `status` is what the Rust command `update_status` returns (src-tauri/src/release_update.rs):
// { configured, current, latest, notes, available, pieces: {ui, core, engine}, bytes, pending, busy, fetchError, lastResult }.
import { UPD } from '../strings.js';

/** Re-check GitHub this often while the app is open. */
export const CHECK_EVERY_MS = 3 * 60 * 60 * 1000;

/** The localStorage key remembering which release channel updates check. */
export const UPDATE_CHANNEL_KEY = 'banditur_update_channel';

/** The update channel: 'beta' only when the stored value is 'beta', else 'stable'. */
export function updateChannel(storage) {
  return storage?.getItem(UPDATE_CHANNEL_KEY) === 'beta' ? 'beta' : 'stable';
}

/** Remember the channel: 'beta', or 'stable' for anything else. */
export function setUpdateChannel(storage, value) {
  storage?.setItem(UPDATE_CHANNEL_KEY, value === 'beta' ? 'beta' : 'stable');
}

/** Why an update must not start now ('' when it may): work in a tool lane is running. */
export function busyReason(busy = {}) {
  if (Object.values(busy).some(Boolean)) return UPD.busy_work;
  return '';
}

/** Is there something to tell the user about (dot on the Settings button)? */
export function needsAttention(status) {
  return !!status?.configured && !status.busy && !!(status.available || status.pending);
}

/**
 * Ask at launch? Only the first check that finds an update (or a staged one), and only once per launch:
 * `asked` is the version already asked about this launch ('' = none yet).
 */
export function shouldPrompt(status, asked = '') {
  if (asked) return false;
  return needsAttention(status) && !!status.latest;
}

/** The release notes as lines for the prompt: trimmed, no empty lines, a leading "- " or "* " dropped. → string[] */
export function noteLines(notes) {
  return String(notes || '').split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);
}

/**
 * The one state the card shows, most important first:
 * running | unconfigured | pending | available | offline | current
 */
export function updateState(status, { running = false } = {}) {
  if (running || status?.busy) return 'running';
  if (!status?.configured) return 'unconfigured';
  if (status.pending) return 'pending';
  if (status.available) return 'available';
  if (status.fetchError && !status.latest) return 'offline';
  return 'current';
}

/** The state line(s). → string[] */
export function stateLines(status, { running = false } = {}) {
  const st = updateState(status, { running });
  switch (st) {
    case 'running': return [UPD.updating];
    case 'unconfigured': return [UPD.not_set_up];
    case 'pending': return [UPD.pending];
    case 'available': return [UPD.available(status.latest)];
    case 'offline': return [status.fetchError || UPD.offline];
    default: return [UPD.up_to_date];
  }
}

/** The Aġġorna button: { label, disabled, reason }. A reason is shown beside a disabled button. */
export function buttonState(status, { running = false, checking = false, busy = '' } = {}) {
  const st = updateState(status, { running });
  const label = st === 'running' ? UPD.updating : st === 'pending' ? UPD.restart_now : UPD.update;
  if (st === 'running') return { label, disabled: true, reason: running ? '' : UPD.busy_update };
  if (checking) return { label, disabled: true, reason: '' };
  if (st !== 'available' && st !== 'pending') return { label, disabled: true, reason: '' };
  if (busy) return { label, disabled: true, reason: busy };
  return { label, disabled: false, reason: '' };
}

/** `update-result.json` (left by the restart helper) → { type: 'ok' | 'error', msg } for a toast or notice. */
export function resultNotice(result, { ui = false } = {}) {
  if (!result || typeof result !== 'object') return null;
  if (result.ok) return { type: 'ok', msg: (ui ? UPD.done_ok_ui : UPD.done_ok)(result.version || '') };
  return { type: 'error', msg: UPD.done_bad(String(result.error || '?')) };
}

/** What the app does after `update_install`: 'restart' (a new app is staged) | 'reload' (new interface) | 'none'. */
export function nextStep(outcome) {
  if (outcome?.restart) return 'restart';
  if (outcome?.ui) return 'reload';
  return 'none';
}

/** 12 345 678 → "12 MB"; 1.4e9 → "1.4 GB"; 0 → "". */
export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(n / 1048576))} MB`;
}

/** The pieces an update will download, as words: "interface, app". */
export function piecesText(pieces) {
  return ['engine', 'ui', 'core'].filter((p) => pieces?.[p]).map((p) => UPD.piece[p]).join(', ');
}

/** `update://progress` { piece, pct } → the line shown while installing. */
export function progressText(p) {
  if (!p || !UPD.piece[p.piece]) return UPD.updating;
  return UPD.downloading(UPD.piece[p.piece], p.pct);
}
