// The sidebar's pages (components/Sidebar.svelte). Kalendarju sits at the top next to Home; the rest are grouped
// by what you do with them: Admin, Video, Photo. Pure, so it can be tested; the state lives in app.svelte.js.

/** kind: 'view' → go(id), 'tool' → openTool(id). `key` is the ⌘ digit, if any. */
export const TOP = [
  { id: 'kalendarju', kind: 'view', label: 'Kalendarju', icon: 'calendar', desc: 'Posts, avvenimenti, kampanji u to-do tal-kalendarju', key: '1' },
];

export const GROUPS = [
  { id: 'admin', label: 'Admin', items: [
    { id: 'xoghol', kind: 'view', label: 'Pjana', icon: 'grid', desc: 'Boards u Gantt tax-xogħol', key: '2' },
    { id: 'brand', kind: 'view', label: 'Brand guide', icon: 'flag', desc: 'Kuluri, fonts, formats u logos' },
  ] },
  { id: 'video', label: 'Video', items: [
    { id: 'traskrittura', kind: 'tool', label: 'Traskrittura', icon: 'captions', desc: 'Subtitles minn video', key: '3' },
    { id: 'murtali', kind: 'tool', label: 'Murtali', icon: 'video', desc: 'Murtali → Reel' },
    { id: 'awdjo', kind: 'tool', label: 'Awdjo', icon: 'video', desc: 'Vuċi nadifa' },
    { id: 'ordna', kind: 'tool', label: 'Ordna', icon: 'video', desc: 'Footage → Main, Secondary u B-roll għal DaVinci' },
    { id: 'youtube', kind: 'tool', label: 'YouTube', icon: 'download', desc: 'Niżżel bħala MP4 jew MP3', key: '6' },
  ] },
  { id: 'photo', label: 'Photo', items: [
    { id: 'ritratti', kind: 'tool', label: 'Album', icon: 'camera', desc: 'RAW → JPG, watermark, daqs u duplikati', key: '5' },
    { id: 'isfond', kind: 'tool', label: 'Isfond', icon: 'image', desc: 'Neħħi l-isfond u żomm it-trab' },
    { id: 'posts', kind: 'tool', label: 'Posts', icon: 'template', desc: 'Awguri, kondoljanzi u oħrajn minn template', key: '4' },
  ] },
];

/** Is `item` the page open now? `app` is { view, tool }. */
export function itemActive(item, app) {
  if (item.kind === 'view') return app.view === item.id;
  return app.view === 'studio' && app.tool === item.id;
}

/** The id of the group that holds the open page, or null (Home, Kalendarju, Settings). */
export function activeGroup(app, groups = GROUPS) {
  return groups.find((g) => g.items.some((i) => itemActive(i, app)))?.id ?? null;
}
