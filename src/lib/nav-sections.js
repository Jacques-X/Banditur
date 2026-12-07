// The toolbar's sections (Soċjali, Studio). Each one is a name in the bar; its pages slide out
// sideways next to it. Pure, so it can be tested; the state lives in app.svelte.js, the markup in
// components/Toolbar.svelte.

/** kind: 'view' → go(id), 'tool' → openTool(id). `key` is the ⌘ digit, if any. */
export const SECTIONS = [
  { id: 'social', label: 'Soċjali', items: [
    { id: 'kalendarju', kind: 'view', label: 'Kalendarju', icon: 'calendar', key: '1' },
    { id: 'xoghol', kind: 'view', label: 'Pjana', icon: 'grid', desc: 'Boards u Gantt tax-xogħol', key: '2' },
    { id: 'posts', kind: 'tool', label: 'Posts', icon: 'template', key: '4' },
    { id: 'brand', kind: 'view', label: 'Brand guide', icon: 'flag' },
  ] },
  { id: 'studio', label: 'Studio', items: [
    { id: 'traskrittura', kind: 'tool', label: 'Traskrittura', icon: 'captions', key: '3' },
    { id: 'murtali', kind: 'tool', label: 'Murtali', icon: 'video' },
    { id: 'awdjo', kind: 'tool', label: 'Awdjo', icon: 'video' },
    { id: 'ritratti', kind: 'tool', label: 'Album', icon: 'camera', key: '5' },
    { id: 'youtube', kind: 'tool', label: 'YouTube', icon: 'download', key: '6' },
  ] },
];

/** Is `item` the page open now? `app` is { view, tool }. */
export function itemActive(item, app) {
  if (item.kind === 'view') return app.view === item.id;
  return app.view === 'studio' && app.tool === item.id;
}

/** The id of the section that holds the open page, or null (Home, Settings). */
export function activeSection(app, sections = SECTIONS) {
  return sections.find((s) => s.items.some((i) => itemActive(i, app)))?.id ?? null;
}
