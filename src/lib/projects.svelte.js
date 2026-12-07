// Small cached index; native JSON records are the durable source of truth.
import { invoke, isTauri, openDialog, saveDialog } from './tauri.js';
import { summarize } from './project-summary.js';
// `projects.items` holds summaries (no `data`, see project-summary.js); `getProject(id)` fetches a whole record.
const browserRecords = () => JSON.parse(localStorage.getItem('banditur_projects') || '[]');
export const projects = $state({ items: [], loaded: false, error: '' });
let pending = Promise.resolve();
export async function loadProjects() {
  try {
    projects.items = isTauri ? await invoke('list_projects') : browserRecords().map(summarize);
    projects.loaded = true;
    projects.error = '';
  } catch (e) {
    projects.error = String(e);
  }
}
/** The complete record of one project (its `data` included), read when the project is opened. */
export async function getProject(id) {
  await pending.catch(() => {});
  if (isTauri) return invoke('read_project', { id });
  const record = browserRecords().find((p) => p.id === id);
  if (!record) throw new Error('Il-proġett ma nstabx.');
  return record;
}
export function saveProject(project) {
  const record = JSON.parse(JSON.stringify({ ...project, version: 1, savedAt: Date.now() }));
  // Serialise disk writes so an older autosave cannot win a race with a new one.
  const write = pending
    .catch(() => {})
    .then(async () => {
      if (isTauri) await invoke('save_project', { project: record });
      if (!isTauri) localStorage.setItem('banditur_projects', JSON.stringify([record, ...browserRecords().filter((p) => p.id !== record.id)]));
      projects.items = [summarize(record), ...projects.items.filter((p) => p.id !== record.id)];
      projects.error = '';
      return record;
    });
  pending = write;
  return write.catch((e) => {
    projects.error = String(e);
    throw e;
  });
}
export async function removeProject(id) {
  await pending.catch(() => {});
  if (isTauri) await invoke('delete_project', { id });
  else localStorage.setItem('banditur_projects', JSON.stringify(browserRecords().filter((p) => p.id !== id)));
  projects.items = projects.items.filter((p) => p.id !== id);
}
export async function exportProject(project, includeMedia = false) {
  // A failed earlier save has already been reported; it must not block this export.
  await pending.catch(() => {});
  const path = await saveDialog({
    defaultPath: `${project.name || 'Proġett'}.banditur`,
    filters: [{ name: 'Banditur', extensions: ['banditur'] }],
  });
  if (path)
    await invoke('export_project', { project: JSON.parse(JSON.stringify(project)), path, includeMedia });
}
export async function importProject() {
  const path = await openDialog({ filters: [{ name: 'Banditur', extensions: ['banditur'] }] });
  if (!path) return null;
  const project = await invoke('import_project', { path });
  await loadProjects();
  return project;
}
export const eventWork = $state({ id: '', name: '' });
export function useEvent(id, name = '') {
  eventWork.id = id || '';
  eventWork.name = name;
}
