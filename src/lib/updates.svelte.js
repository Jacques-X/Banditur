// Updates from GitHub releases (see src-tauri/src/release_update.rs). `checkUpdates()` asks the app whether a newer
// release exists and which pieces it would download; `startUpdate()` downloads them (progress arrives as
// `update://progress`). A new interface is reloaded at once; a new app is staged and, after a confirmation, a helper
// swaps it in and reopens Banditur. The pure decisions are in updates.js.
import { app, confirm, toast, openSettings } from './app.svelte.js';
import { invoke, listen, isTauri, isMock } from './tauri.js';
import { everyVisible } from './visible.js';
import { friendlyError, UPD } from '../strings.js';
import { refreshCapabilities } from './capabilities.svelte.js';
import { CHECK_EVERY_MS, shouldPrompt, busyReason, nextStep, progressText, resultNotice, updateChannel } from './updates.js';

export const upd = $state({
  status: null,     // update_status, or null before the first answer / outside the app
  checking: false,
  running: false,   // an update started from here is in progress
  progress: '',
  error: null,      // { msg } of the last failure, shown in Settings
  prompt: false,    // the "what's new" dialog is open (UpdatePrompt.svelte)
});

let asked = '';         // the version the launch prompt was shown for (once per launch)
let shownLast = false;  // the previous restart's result is shown once per launch

const available = () => isTauri || isMock();

export const busyNow = () => busyReason(app.busy);

export async function checkUpdates() {
  if (!available() || upd.checking || upd.running) return;
  upd.checking = true;
  try {
    upd.status = await invoke('update_status', { channel: updateChannel(localStorage) });
    if (!shownLast) { shownLast = true; await showLastResult(upd.status); }
    if (shouldPrompt(upd.status, asked)) { asked = upd.status.latest; upd.prompt = true; }
  } catch (e) {
    // Not fatal: the card keeps what it had. A failed check is not worth a toast.
    console.warn('update_status', e);
  } finally {
    upd.checking = false;
  }
}

/** The result left by the restart helper: shown once, then forgotten. */
async function showLastResult(status) {
  const n = resultNotice(status?.lastResult);
  if (!n) return;
  if (n.type === 'ok') toast(n.msg, 'ok');
  else {
    upd.error = { msg: n.msg };
    toast(n.msg, 'error', { label: 'Ara', onClick: () => openSettings('aggornamenti') });
  }
  try { await invoke('update_clear_result'); } catch { /* it is shown; leaving the file is harmless */ }
}

function fail(e) {
  upd.running = false; upd.progress = '';
  const msg = friendlyError(e?.message || e);
  upd.error = { msg };
  toast(msg, 'error');
}

export function closePrompt() { upd.prompt = false; }

export async function startUpdate() {
  upd.prompt = false;
  if (!available() || upd.running) return;
  const reason = busyNow();
  if (reason) { toast(reason, 'warn'); return; }
  upd.error = null;
  upd.running = true;
  upd.progress = UPD.updating;
  const latest = upd.status?.latest || '';
  try {
    // A staged app only needs the restart.
    const outcome = upd.status?.pending ? { restart: true, ui: false } : await invoke('update_install', { channel: updateChannel(localStorage) });
    const step = nextStep(outcome);
    if (step === 'restart') {
      if (!await confirm(UPD.confirm_core, { yes: UPD.confirm_yes, no: UPD.confirm_no, danger: true })) {
        upd.running = false; upd.progress = '';
        await checkUpdates(); // the new app stays staged: the card now offers the restart
        return;
      }
      upd.progress = UPD.restarting;
      await invoke('update_restart'); // the app quits a moment later; `running` stays on
      return;
    }
    upd.running = false; upd.progress = '';
    refreshCapabilities(); // a new engine may bring (or lose) a tool
    if (step === 'reload') {
      toast(UPD.done_ok_ui(latest), 'ok');
      await checkUpdates();
      // Give the toast a moment, then show the new interface.
      setTimeout(() => { invoke('reload_interface').catch(() => {}); }, 900);
      return;
    }
    toast(UPD.done_ok(latest), 'ok');
    await checkUpdates();
  } catch (e) {
    fail(e);
    await checkUpdates();
  }
}

/** Start checking: now, and every 3 hours while the window is visible. Listens for download progress. → stop() */
export function startUpdateChecks() {
  if (!available()) return () => {};
  let unlisten = () => {};
  let stopped = false;
  listen('update://progress', (e) => { if (upd.running) upd.progress = progressText(e.payload); })
    .then((u) => { if (stopped) u(); else unlisten = u; })
    .catch(() => {});
  checkUpdates();
  const stopTimer = everyVisible(checkUpdates, CHECK_EVERY_MS);
  return () => { stopped = true; unlisten(); stopTimer(); };
}
