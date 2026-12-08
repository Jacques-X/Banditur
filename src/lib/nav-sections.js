// The toolbar's sections (Soċjali, Studio). A section's name opens its home page (views/SectionHome.svelte, a card
// per page) and, while you are in the section, its pages sit next to the name in the bar. Pure, so it can be
// tested; the state lives in app.svelte.js, the markup in components/Toolbar.svelte.

export const BACKEND_PAGES = ['website', 'screen'];

/** kind: 'view' → go(id), 'tool' → openTool(id), 'backend' → openBackend(id). `key` is the ⌘ digit, if any. */
export const SECTIONS = [
  { id: 'social', label: 'Soċjali', blurb: 'Il-kalendarju, il-pjana, il-posts, il-brand guide, il-website u l-iskrins', items: [
    { id: 'kalendarju', kind: 'view', label: 'Kalendarju', icon: 'calendar', desc: 'Posts, avvenimenti, kampanji u to-do tal-kalendarju', key: '1' },
    { id: 'xoghol', kind: 'view', label: 'Pjana', icon: 'grid', desc: 'Boards u Gantt tax-xogħol', key: '2' },
    { id: 'posts', kind: 'tool', label: 'Posts', icon: 'template', desc: 'Awguri, kondoljanzi u oħrajn minn template', key: '4' },
    { id: 'brand', kind: 'view', label: 'Brand guide', icon: 'flag', desc: 'Kuluri, fonts, formats u logos' },
    { id: 'website', kind: 'backend', label: 'Website', icon: 'link', desc: 'Paġni, attivitajiet, formoli u midja tas-sit' },
    { id: 'screen', kind: 'backend', label: 'Screen', icon: 'grid', desc: 'Kontroll tal-iskrins tal-avviżi' },
  ] },
  { id: 'studio', label: 'Studio', blurb: 'Video, awdjo, albums u YouTube', items: [
    { id: 'traskrittura', kind: 'tool', label: 'Traskrittura', icon: 'captions', desc: 'Subtitles minn video', key: '3' },
    { id: 'murtali', kind: 'tool', label: 'Murtali', icon: 'video', desc: 'Murtali → Reel' },
    { id: 'awdjo', kind: 'tool', label: 'Awdjo', icon: 'video', desc: 'Vuċi nadifa' },
    { id: 'ritratti', kind: 'tool', label: 'Album', icon: 'camera', desc: 'RAW → JPG, watermark, daqs u duplikati', key: '5' },
    { id: 'youtube', kind: 'tool', label: 'YouTube', icon: 'download', desc: 'Niżżel bħala MP4 jew MP3', key: '6' },
  ] },
];

/** Is `item` the page open now? `app` is { view, tool, section, backendPart }. */
export function itemActive(item, app) {
  if (item.kind === 'view') return app.view === item.id;
  if (item.kind === 'tool') return app.view === 'studio' && app.tool === item.id;
  return app.view === 'backend' && app.backendPart === item.id;
}

/** The id of the section that holds the open page (or whose home page is open), or null (Home, Settings). */
export function activeSection(app, sections = SECTIONS) {
  if (app.view === 'section') return sections.some((s) => s.id === app.section) ? app.section : null;
  return sections.find((s) => s.items.some((i) => itemActive(i, app)))?.id ?? null;
}
