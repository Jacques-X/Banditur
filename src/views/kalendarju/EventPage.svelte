<script>
  // One event's page in Kalendarju: when and where, and everything made for it — subtitle and post
  // projects, Studio outputs. "Aħdem fuqu" makes it the active event, so new Studio work is linked to it.
  import XIcon from '@lucide/svelte/icons/x';
  import CaptionsIcon from '@lucide/svelte/icons/captions';
  import TemplateIcon from '@lucide/svelte/icons/layout-template';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import { Button } from '$lib/components/ui/button/index.js';
  import { app } from '../../lib/app.svelte.js';
  import { openPath } from '../../lib/tauri.js';
  import { MONTHS } from '../../lib/format.js';
  import { projects, eventWork, useEvent, saveProject } from '../../lib/projects.svelte.js';
  import { studioJobs } from '../../lib/studio-jobs.svelte.js';
  import { openProject } from '../../lib/handoff.svelte.js';
  import { eventColor } from './calendar.svelte.js';
  import TodoList from './TodoList.svelte';
  import { dayOf, timeOf } from './model.js';

  let { event, onedit, onclose, todos = [], today = '', onaddtodo, ontoggletodo, onremovetodo } = $props();

  const REPEAT = { daily: 'kuljum', weekly: 'kull ġimgħa', monthly: 'kull xahar', yearly: 'kull sena' };
  const when = $derived.by(() => {
    const d = dayOf(event.start);
    const date = `${+d.slice(8, 10)} ta' ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
    return event.allDay ? `${date} · il-jum kollu` : `${date} · ${timeOf(event.start)}`;
  });
  const active = $derived(eventWork.id === event.id);
  const made = $derived(projects.items.filter((p) => p.kind !== 'event' && p.eventId === event.id));
  const outputs = $derived(studioJobs.filter((j) => j.eventId === event.id && j.path));

  async function work() {
    if (active) { useEvent(''); return; }
    useEvent(event.id, event.title);
    await saveProject({ id: `event-${event.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)}`, version: 1, kind: 'event', name: event.title, eventId: event.id, data: { event: $state.snapshot(event), profileId: app.profileId } });
  }
</script>

<div class="grid gap-4">
  <div class="flex items-start gap-3">
    <span class="w-1 shrink-0 self-stretch rounded-full" style:background={eventColor(event)}></span>
    <div class="grid min-w-0 flex-1 gap-1"><h2 class="text-base font-semibold tracking-tight">{event.title}</h2><p class="text-muted-foreground text-xs">{when}{event.repeat ? ` · ↻ ${REPEAT[event.repeat.freq] || ''}` : ''}</p></div>
    <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={onclose}><XIcon /></Button>
  </div>
  {#if event.location}<p class="text-muted-foreground text-sm">{event.location}</p>{/if}
  {#if event.description}<p class="text-sm whitespace-pre-wrap">{event.description}</p>{/if}

  <div><Button variant="outline" size="sm" onclick={onedit}>Editja</Button></div>

  <Button variant={active ? 'secondary' : 'default'} class="h-auto w-full flex-col items-start gap-1 py-3 text-left whitespace-normal" aria-pressed={active} onclick={work}>
    <span class="text-sm font-medium">{active ? 'Qed taħdem fuqu' : 'Aħdem fuq dan l-avveniment'}</span>
    <span class="text-xs font-normal opacity-80">{active ? 'Proġetti ġodda jintrabtu miegħu. Agħfas biex tieqaf.' : 'X-xogħol tal-Studio ġdid jintrabat miegħu.'}</span>
  </Button>

  <div class="grid gap-1">
    <h3 class="text-muted-foreground text-sm font-medium">Proġetti u files</h3>
    {#each made as p (p.id)}
      <Button variant="ghost" class="h-auto w-full justify-start gap-2 py-2 font-normal" onclick={() => openProject(p)}>{#if p.kind === 'subtitles'}<CaptionsIcon />{:else}<TemplateIcon />{/if}<span class="min-w-0 flex-1 truncate text-left">{p.name}</span><span class="text-muted-foreground text-xs">{p.kind === 'subtitles' ? 'Subtitles' : 'Design'}</span></Button>
    {/each}
    {#each outputs as j (j.id)}
      <Button variant="ghost" class="h-auto w-full justify-start gap-2 py-2 font-normal" onclick={() => openPath(j.path)}><FolderIcon /><span class="min-w-0 flex-1 truncate text-left">{j.name}</span><span class="text-muted-foreground text-xs">Iftaħ</span></Button>
    {/each}
    {#if !made.length && !outputs.length}<p class="text-muted-foreground text-sm">Xejn s'issa. {active ? '' : 'Agħfas “Aħdem fuq dan l-avveniment” u x-xogħol li tagħmel jidher hawn.'}</p>{/if}
  </div>
  <TodoList items={todos} {today} onadd={onaddtodo} ontoggle={ontoggletodo} onremove={onremovetodo} />
</div>
