// The toolbar's sections (Soċjali, Studio, Backend). Each one is a name in the bar; its pages slide out
// sideways next to it. Pure, so it can be tested; the state lives in app.svelte.js, the markup in
// components/Toolbar.svelte.

export const BACKEND_PAGES = ['website', 'screen'];

/** kind: 'view' → go(id), 'tool' → openTool(id), 'backend' → openBackend(id). `key` is the ⌘ digit, if any. */
export const SECTIONS = [
  { id: 'social', label: 'Soċjali', items: [
    { id: 'kalendarju', kind: 'view', label: 'Kalendarju', icon: 'calendar', key: '1' },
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
  { id: 'backend', label: 'Backend', items: [
    { id: 'website', kind: 'backend', label: 'Website', icon: 'link' },
    { id: 'screen', kind: 'backend', label: 'Screen', icon: 'grid' },
  ] },
];

/** Is `item` the page open now? `app` is { view, tool, backendPart }. */
export function itemActive(item, app) {
  if (item.kind === 'view') return app.view === item.id;
  if (item.kind === 'tool') return app.view === 'studio' && app.tool === item.id;
  return app.view === 'backend' && app.backendPart === item.id;
}

/** The id of the section that holds the open page, or null (Home, Settings). */
export function activeSection(app, sections = SECTIONS) {
  return sections.find((s) => s.items.some((i) => itemActive(i, app)))?.id ?? null;
}
