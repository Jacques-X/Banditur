<script>
  // ⌘K (Ctrl+K on Windows): one box to go anywhere — screens, common actions, calendar events and projects. Matching is in lib/palette.js.
  import { onMount } from 'svelte';
  import * as Command from '$lib/components/ui/command/index.js';
  import Icon from './Icon.svelte';
  import { holdModal } from './Modal.svelte';
  import { app, go, openTool, openSettings, TOOLS } from '../lib/app.svelte.js';
  import { search } from '../lib/palette.js';
  import { keys } from '../lib/platform.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { projects } from '../lib/projects.svelte.js';
  import { openProject } from '../lib/handoff.svelte.js';
  import { cal, eventsFor, today, openTodo } from '../views/kalendarju/calendar.svelte.js';

  const TOOL_WORDS = {
    traskrittura: 'subtitles srt video', murtali: 'murtali fireworks reel', ritratti: 'ritratti photos album marka watermark raw jpg ssortja',
    ordna: 'ordna footage sort main secondary b-roll broll davinci resolve timeline fcpxml camera multicam sinkronizza',
    isfond: 'isfond background remove cutout cut out transparent png dust trab zokkor ritratt',
    awdjo: 'awdjo audio speech enhance noise clean ħoss vuci storbju davinci resolve',
  };


  let { onclose } = $props();
  let q = $state('');
  let value = $state('0');
  onMount(holdModal);

  const dmy = (d) => `${+d.slice(8, 10)}/${+d.slice(5, 7)}/${d.slice(2, 4)}`;
  const run = (fn) => () => { onclose(); fn(); };

  // Built once when the box opens: the data does not change while it is open.
  const items = (() => {
    const out = [
      { title: 'Kalendarju', hint: 'Screen', icon: 'calendar', key: keys('⌘1'), rank: 0, run: run(() => go('kalendarju')) },
      { title: 'Brand guide', hint: 'Screen', icon: 'flag', keywords: 'brand logo kuluri colours fonts lut tone captions marka', rank: 0, run: run(() => go('brand')) },
      { title: 'To-do', hint: 'Kalendarju', icon: 'calendar', keywords: 'kompiti tasks', rank: 0, run: run(() => openTodo()) },
      { title: 'Pjana', hint: 'Screen', icon: 'grid', key: keys('⌘2'), keywords: 'xoghol boards tasks kanban gantt', rank: 0, run: run(() => go('xoghol')) },
      ...TOOLS.filter((t) => t.id !== 'awdjo' || awdjoOk()).map((t) => ({ title: t.label, hint: t.desc, icon: t.icon, key: t.key ? keys(`⌘${t.key}`) : '', keywords: TOOL_WORDS[t.id] ?? '', rank: 0, run: run(() => openTool(t.id)) })),
      { title: 'Avveniment ġdid', hint: 'Azzjoni', icon: 'plus', keywords: 'new event calendar', rank: 1, run: run(() => go('kalendarju')) },
      { title: 'Import watermark pack', hint: 'Settings → Watermarks', icon: 'drop', keywords: 'bwpack', rank: 1, run: run(() => openSettings('marki')) },
      ...[['sistema', 'Sistema'], ['dehra', 'Dehra'], ['marki', 'Watermarks'], ['aggornamenti', 'Aġġornamenti'], ['shortcuts', 'Shortcuts']]
        .map(([id, label]) => ({ title: `Settings: ${label}`, hint: 'Settings', icon: 'sliders', key: id === 'sistema' ? keys('⌘,') : '', rank: 2, run: run(() => openSettings(id)) })),
    ];
    let events = [];
    try { events = eventsFor(app.profileId); } catch { /* unreadable calendar */ }
    const t = today();
    // Coming events first, then past ones, newest first.
    events = [...events].sort((a, b) => {
      const fa = a.start.slice(0, 10) >= t, fb = b.start.slice(0, 10) >= t;
      return fa !== fb ? (fa ? -1 : 1) : fa ? (a.start < b.start ? -1 : 1) : (a.start > b.start ? -1 : 1);
    });
    for (const e of events.slice(0, 300))
      out.push({ title: e.title, hint: `Avveniment · ${dmy(e.start)}${e.location ? ` · ${e.location}` : ''}`, icon: 'calendar', rank: 3,
        run: run(() => { cal.day = e.start.slice(0, 10); cal.focus = e.id; go('kalendarju'); }) });
    for (const p of projects.items.filter((p) => p.kind !== 'event').slice(0, 100))
      out.push({ title: p.name, hint: p.kind === 'subtitles' ? 'Proġett · Traskrittura' : p.kind === 'fireworks' ? 'Proġett · Murtali' : 'Proġett · Posts', icon: p.kind === 'subtitles' ? 'captions' : p.kind === 'fireworks' ? 'video' : 'template', rank: 4, run: run(() => openProject(p)) });
    return out;
  })();

  const results = $derived(search(items, q, 12));
  $effect(() => { q; value = '0'; });
</script>

<Command.Dialog data-sc open={true} onOpenChange={(o) => { if (!o) onclose(); }} bind:value shouldFilter={false} loop
  title="Fittex" description="Mur fejn trid jew fittex" class="sm:max-w-xl">
  <Command.Input bind:value={q} placeholder="Mur fejn trid jew fittex… (screens, avvenimenti, proġetti)" aria-label="Fittex" spellcheck="false" autocomplete="off" />
  <Command.List class="max-h-[min(420px,60vh)]" aria-label="Riżultati">
    <Command.Empty>Ma nstab xejn.</Command.Empty>
    <Command.Group>
      {#each results as r, i (i)}
        <Command.Item value={String(i)} onSelect={r.run}>
          <Icon name={r.icon || 'chevronRight'} size={16} />
          <span class="truncate">{r.title}</span>
          <span class="text-muted-foreground min-w-0 flex-1 truncate text-right text-xs">{r.hint}</span>
          {#if r.key}<Command.Shortcut class="ml-2 w-8 text-right">{r.key}</Command.Shortcut>{/if}
        </Command.Item>
      {/each}
    </Command.Group>
  </Command.List>
</Command.Dialog>
