// Home: what to show, kept pure so it can be tested.

/** The "Jmiss" rows without anything already listed in "Issa" (matched by key). */
export function withoutShown(coming, shownKeys) {
  const shown = new Set(shownKeys);
  return coming.filter((c) => !shown.has(c.key));
}

const TOOL_OF = { subtitles: 'Traskrittura', fireworks: 'Murtali' };

/**
 * "Kompla": the last opened Traskrittura / Murtali / Posts projects of this profile, newest first.
 * Event records are not work to resume; a project saved for another profile is skipped.
 */
export function resumeCards(items, profileId, max = 3) {
  return [...(items || [])]
    .filter((p) => p && p.kind !== 'event' && (!p.summary?.profileId || p.summary.profileId === profileId))
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .slice(0, max)
    .map((p) => ({ project: p, tool: TOOL_OF[p.kind] || 'Posts', name: p.name || 'Proġett bla isem' }));
}
