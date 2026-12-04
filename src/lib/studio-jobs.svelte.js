// Common activity index for the native lanes; command owners keep their own UI.
import { eventWork } from './projects.svelte.js';
import { ls } from './app.svelte.js';
export const studioJobs = $state(
  ls
    .list('banditur_studio_jobs')
    .map((j) => ({ ...j, state: ['running', 'queued'].includes(j.state) ? 'interrupted' : j.state })),
);
let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  ls.set('banditur_studio_jobs', JSON.stringify(studioJobs));
}
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { if (saveTimer) saveNow(); });

// State transitions are durable immediately; progress-only updates are coalesced.
export function updateStudioJobs(updates) {
  let changed = false, urgent = false;
  for (const [id, patch] of updates) {
    let j = studioJobs.find((entry) => entry.id === id);
    if (!j) {
      studioJobs.unshift({ id, at: Date.now(), eventId: eventWork.id, ...patch });
      changed = urgent = true;
    } else {
      if (!Object.entries(patch).some(([key, value]) => j[key] !== value)) continue;
      if (patch.state !== undefined && patch.state !== j.state) urgent = true;
      Object.assign(j, patch);
      changed = true;
    }
  }
  if (!changed) return;
  studioJobs.splice(40);
  if (urgent) saveNow();
  else if (!saveTimer) saveTimer = setTimeout(saveNow, 1000);
}
export function updateStudioJob(id, patch) { updateStudioJobs([[id, patch]]); }
