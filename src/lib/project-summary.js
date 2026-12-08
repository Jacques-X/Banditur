// The part of a saved project that Home, ⌘K and the "recent" lists need. The native `list_projects`
// returns this shape (see `summarize` in projects.rs); the browser mock builds it with `summarize`.
// A summary has no `data`: the complete record is fetched with `getProject(id)` when it is opened.

/** Every top-level field but `data`, plus `summary` (owner profile, counts, source path). */
export function summarize(project) {
  const { data, ...rest } = project || {};
  const d = data || {};
  const summary = {};
  if (typeof d.profileId === 'string') summary.profileId = d.profileId;
  if (project?.kind === 'subtitles') summary.cues = Array.isArray(d.cues) ? d.cues.length : 0;
  if (project?.kind === 'fireworks') {
    summary.items = Array.isArray(d.items) ? d.items.length : 0;
    if (typeof d.sources?.[0]?.path === 'string') summary.sourcePath = d.sources[0].path;
  }
  return { ...rest, summary };
}

/** True for a complete record (it has `data`), false for a summary. */
export const isFull = (p) => !!p && p.data !== undefined;
