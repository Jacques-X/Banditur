<script>
  // One campaign at a glance, in Kalendarju's side panel: its days and goal, its planned posts,
  // each week against the target, and the empty days still ahead (each one click away from a new
  // planned post). Everything counts by link: a planned post is in the campaign once it names it,
  // whatever its date and status.
  import XIcon from '@lucide/svelte/icons/x';
  import FlagIcon from '@lucide/svelte/icons/flag';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { MONTHS_SHORT } from '../../lib/format.js';
  import { campaignWeeks, emptyDays, runs, STATUS_NAMES, STATUSES, isPrepared, mix, perPlatform, byOwner, dueOf } from './campaigns.js';
  import { platformById } from '../../platforms.js';
  import { addDays, daysBetween } from './model.js';
  import TodoList from './TodoList.svelte';

  let { campaign, slots, events, today, filtered, onedit, onclose, onfilter, onpick, onnewslot, onopenslot, todos = [], onaddtodo, ontoggletodo, onremovetodo } = $props();

  const short = (d) => `${+d.slice(8)} ${MONTHS_SHORT[+d.slice(5, 7) - 1]}`;
  const length = $derived(daysBetween(campaign.from, campaign.to) + 1);

  const mine = $derived(slots.filter((s) => s.campaign === campaign.id).sort((a, b) => (a.day + a.time < b.day + b.time ? -1 : 1)));
  const linkedEvents = $derived(events.filter((e) => e.campaign === campaign.id));
  // What the campaign has: its planned posts, whatever their status.
  const dated = $derived(mine.map((s) => s.day));
  const types = $derived(mix(mine));
  const topType = $derived(Math.max(1, ...types.map((t) => t.count)));
  const plats = $derived(Object.entries(perPlatform(mine)).sort((a, b) => b[1] - a[1]));
  const people = $derived(byOwner(mine, today));
  const weekRows = $derived(campaignWeeks(campaign, dated));
  const gaps = $derived(runs(emptyDays(campaign, dated, today)));
  const byStatus = $derived(STATUSES.map((st) => [st, mine.filter((s) => s.status === st).length]));
  const phase = $derived(today < campaign.from ? `Tibda fi ${daysBetween(today, campaign.from)} ijiem` : today > campaign.to ? 'Għaddiet' : `Jum ${daysBetween(campaign.from, today) + 1} minn ${length}`);
</script>

<div class="grid gap-4">
  <div class="flex items-center gap-2">
    <span class="size-3 shrink-0 rounded-sm" style:background={campaign.color}></span>
    <h2 class="min-w-0 flex-1 text-base font-semibold tracking-tight">{campaign.name}</h2>
    <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={onclose}><XIcon /></Button>
  </div>
  <div class="grid gap-1">
    <p class="text-muted-foreground text-xs">{short(campaign.from)} – {short(campaign.to)} {campaign.to.slice(0, 4)} · {length} {length === 1 ? 'jum' : 'ijiem'} · {phase}</p>
    {#if campaign.goal}<p class="flex items-center gap-1.5 text-sm"><FlagIcon class="size-3.5" />{campaign.goal}</p>{/if}
  </div>

  <div class="flex flex-wrap gap-2">
    <Button variant="outline" size="sm" onclick={onedit}><PencilIcon data-icon="inline-start" />Editja</Button>
    <Button variant={filtered ? 'secondary' : 'outline'} size="sm" aria-pressed={filtered} onclick={onfilter}>{filtered ? 'Uri kollox' : 'Uri biss din'}</Button>
    <Button variant="outline" size="sm" onclick={() => onnewslot(today > campaign.from && today <= campaign.to ? today : campaign.from)}><PlusIcon data-icon="inline-start" />Ippjana post</Button>
  </div>

  <div class="grid grid-cols-3 gap-2">
    {#snippet stat(n, label)}<div class="bg-muted grid rounded-lg px-2 py-1.5"><b class="text-base">{n}</b><span class="text-muted-foreground text-xs">{label}</span></div>{/snippet}
    {@render stat(mine.length, 'ippjanati')}
    {#each byStatus as [st, n]}{@render stat(n, STATUS_NAMES[st].toLowerCase())}{/each}
    {@render stat(linkedEvents.length, 'avvenimenti')}
  </div>

  <div class="grid gap-1">
    <h3 class="text-muted-foreground text-sm font-medium">Kull ġimgħa{campaign.target ? ` · mira ${campaign.target}` : ''}</h3>
    {#each weekRows as w (w.week)}
      <Button variant="ghost" size="sm" class="grid w-full grid-cols-[52px_1fr_40px] gap-2 px-2 font-normal {addDays(w.week, 6) < today ? 'opacity-55' : ''} {w.short && addDays(w.week, 6) >= today ? 'bg-destructive/10 text-destructive' : ''}" onclick={() => onpick(w.week < campaign.from ? campaign.from : w.week, 'week')}>
        <span class="text-muted-foreground text-left font-mono text-xs">{short(w.week < campaign.from ? campaign.from : w.week)}</span>
        <Progress class="[&>[data-slot=progress-indicator]]:bg-(--c)" style="--c: {campaign.color}" value={Math.min(100, (w.count / Math.max(w.need, w.count, 1)) * 100)} />
        <span class="text-right font-mono text-xs">{w.count}{w.need ? `/${w.need}` : ''}</span>
      </Button>
    {/each}
  </div>

  <div class="grid gap-1">
    <h3 class="text-muted-foreground text-sm font-medium">Ijiem vojta li ġejjin</h3>
    {#each gaps as [a, b] (a)}
      <div class="flex items-center gap-2">
        <Button variant="link" size="sm" class="h-auto px-0" onclick={() => onpick(a, 'month')}>{a === b ? short(a) : `${short(a)} – ${short(b)}`}</Button>
        <span class="text-muted-foreground flex-1 text-xs">{daysBetween(a, b) + 1} {a === b ? 'jum' : 'ijiem'}</span>
        <Button variant="link" size="sm" class="h-auto px-0" onclick={() => onnewslot(a)}>+ ippjana</Button>
      </div>
    {:else}
      <p class="text-muted-foreground text-sm">{today > campaign.to ? 'Il-kampanja għaddiet.' : 'Kull jum li ġej għandu xi ħaġa.'}</p>
    {/each}
  </div>

  <div class="grid gap-1">
    <h3 class="text-muted-foreground text-sm font-medium">Posts ippjanati ({mine.length})</h3>
    {#each mine as s (s.id)}
      <Button variant="ghost" class="h-auto w-full justify-start gap-2 px-2 py-1.5 font-normal" onclick={() => onopenslot(s)}>
        <span class="text-muted-foreground font-mono text-xs">{short(s.day)}{s.time ? ` ${s.time}` : ''}</span>
        <span class="min-w-0 flex-1 truncate text-left">{s.title}{#if s.owner}<span class="text-muted-foreground text-xs">&nbsp;· {s.owner}</span>{/if}</span>
        {#if !isPrepared(s) && dueOf(s) < today}<Badge variant="destructive">Tard</Badge>{/if}
        <Badge variant={s.status === 'done' ? 'default' : s.status === 'idea' ? 'outline' : 'secondary'}>{STATUS_NAMES[s.status]}</Badge>
      </Button>
    {:else}
      <p class="text-muted-foreground text-sm">Xejn ippjanat s’issa.</p>
    {/each}
  </div>

  <div class="grid gap-1">
    <h3 class="text-muted-foreground text-sm font-medium">Taħlita <span class="font-normal">· posts ippjanati</span></h3>
    {#each types as t (t.name)}
      <div class="grid grid-cols-[minmax(0,1fr)_90px_56px] items-center gap-2 px-2 text-sm {t.name ? '' : 'text-muted-foreground'}">
        <span class="truncate">{t.name || 'Bla tip'}</span>
        <Progress class="[&>[data-slot=progress-indicator]]:bg-(--c)" style="--c: {t.name ? campaign.color : 'var(--muted-foreground)'}" value={(t.count / topType) * 100} />
        <span class="text-right font-mono text-xs">{t.count}</span>
      </div>
    {:else}
      <p class="text-muted-foreground text-sm">Xejn s’issa.</p>
    {/each}
    {#if plats.length}<div class="flex flex-wrap gap-1.5 px-2 py-0.5">{#each plats as [id, n] (id)}<Badge variant="outline">{platformById(id)?.short || id} {n}</Badge>{/each}</div>{/if}
    {#if types.length && types.every((t) => t.name && t.count === mine.length)}<p class="text-muted-foreground text-sm">Kollox tip wieħed: ikkunsidra xi Reel jew Story.</p>{/if}
  </div>

  {#if people.length}
    <div class="grid gap-1">
      <h3 class="text-muted-foreground text-sm font-medium">Min qed jagħmel xiex</h3>
      {#each people as o (o.owner)}
        <div class="flex items-center gap-2 px-2 text-sm"><span class="min-w-0 flex-1 truncate" class:text-muted-foreground={!o.owner}>{o.owner || 'Ħadd assenjat'}</span><span class="font-mono text-xs {o.late ? 'text-destructive' : ''}">{o.open} miftuħa{o.late ? ` · ${o.late} tard` : ''}</span></div>
      {/each}
    </div>
  {/if}

  {#if campaign.notes}<div class="grid gap-1"><h3 class="text-muted-foreground text-sm font-medium">Noti</h3><p class="text-sm whitespace-pre-wrap">{campaign.notes}</p></div>{/if}
  <TodoList items={todos} {today} onadd={onaddtodo} ontoggle={ontoggletodo} onremove={onremovetodo} />
</div>
