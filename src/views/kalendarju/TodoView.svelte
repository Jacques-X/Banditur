<script>
  // The To-do tab: every task of the calendar in one list, tied to a post, an event or a campaign
  // (or general). Late, today, this week, later, done. A row says what it is for; clicking that opens
  // it in the calendar.
  import PlusIcon from '@lucide/svelte/icons/plus';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { groupTodos, linkOfTodo, linkFields, isLate } from './todos.js';
  import { dueForSlot } from './todos.js';
  import { dayOf } from './model.js';
  let { todos, slots, events, campaigns, today, owners = [], onadd, ontoggle, onremove, onopen } = $props();

  let title = $state('');
  let due = $state('');
  let link = $state(''); // '' | 'slot:<id>' | 'event:<id>' | 'campaign:<id>'
  let who = $state('');
  let mine = $state('');
  const short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;

  // What to offer in the link menu: posts and events from a few weeks back on, and the running campaigns.
  const openSlots = $derived(slots.filter((s) => s.status !== 'done').sort((a, b) => (a.day < b.day ? -1 : 1)).slice(0, 60));
  const upcomingEvents = $derived(events.filter((e) => dayOf(e.start) >= today).sort((a, b) => (a.start < b.start ? -1 : 1)).slice(0, 40));
  const liveCampaigns = $derived(campaigns.filter((c) => c.to >= today));

  const shown = $derived(mine ? todos.filter((t) => t.owner === mine) : todos);
  const groups = $derived(groupTodos(shown, today));

  /** What a task is for: { text, color, kind }. */
  function forWhat(t) {
    const l = linkOfTodo(t);
    if (l.kind === 'slot') {
      const s = slots.find((x) => x.id === l.id);
      const c = s && campaigns.find((x) => x.id === s.campaign);
      return s ? { text: s.title, color: c?.color || '#8A8379', kind: 'Post' } : null;
    }
    if (l.kind === 'event') { const e = events.find((x) => x.id === l.id); return e ? { text: e.title, color: '#8A8379', kind: 'Avveniment' } : null; }
    if (l.kind === 'campaign') { const c = campaigns.find((x) => x.id === l.id); return c ? { text: c.name, color: c.color, kind: 'Kampanja' } : null; }
    return null;
  }
  function pickLink(v) {
    link = v;
    if (v.startsWith('slot:')) { const s = slots.find((x) => x.id === v.slice(5)); if (s && !due) due = dueForSlot(s); }
  }
  function submit(e) {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    const [kind, id] = link ? [link.slice(0, link.indexOf(':')), link.slice(link.indexOf(':') + 1)] : ['', ''];
    onadd({ title: t, due, owner: who, ...linkFields(kind, id) });
    title = ''; due = ''; link = '';
  }
</script>

<div class="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden" data-sc>
  <form class="flex flex-wrap items-center gap-2 p-0.5" onsubmit={submit}>
    <Input class="min-w-40 flex-[1_1_220px]" bind:value={title} placeholder="X’hemm x’isir? (eż. Ħu r-ritratti tal-festa)" aria-label="Kompitu ġdid" maxlength="120" />
    <NativeSelect.Root class="max-w-[200px]" value={link} onchange={(e) => pickLink(e.currentTarget.value)} aria-label="Marbut ma’">
      <NativeSelect.Option value="">Ġenerali</NativeSelect.Option>
      {#if openSlots.length}<NativeSelect.OptGroup label="Posts">{#each openSlots as s (s.id)}<NativeSelect.Option value={`slot:${s.id}`}>{short(s.day)} · {s.title}</NativeSelect.Option>{/each}</NativeSelect.OptGroup>{/if}
      {#if upcomingEvents.length}<NativeSelect.OptGroup label="Avvenimenti">{#each upcomingEvents as e (e.id)}<NativeSelect.Option value={`event:${e.id}`}>{short(dayOf(e.start))} · {e.title}</NativeSelect.Option>{/each}</NativeSelect.OptGroup>{/if}
      {#if liveCampaigns.length}<NativeSelect.OptGroup label="Kampanji">{#each liveCampaigns as c (c.id)}<NativeSelect.Option value={`campaign:${c.id}`}>{c.name}</NativeSelect.Option>{/each}</NativeSelect.OptGroup>{/if}
    </NativeSelect.Root>
    <Input type="date" class="w-auto" bind:value={due} aria-label="Lest sa" />
    <Input class="w-24" list="td-owners" bind:value={who} placeholder="Min" aria-label="Min jagħmlu" maxlength="60" />
    <datalist id="td-owners">{#each owners as o}<option value={o}></option>{/each}</datalist>
    <Button type="submit"><PlusIcon data-icon="inline-start" />Żid</Button>
  </form>

  {#if owners.length}
    <ToggleGroup.Root type="single" variant="outline" size="sm" spacing={1} class="flex-wrap" value={mine || '\u0000'} onValueChange={(v) => (mine = v && v !== '\u0000' ? v : '')}>
      <ToggleGroup.Item value={'\u0000'}>Kollha</ToggleGroup.Item>
      {#each owners as o}<ToggleGroup.Item value={o}>{o}</ToggleGroup.Item>{/each}
    </ToggleGroup.Root>
  {/if}

  <div class="bg-card min-h-0 flex-1 overflow-y-auto rounded-xl border p-4">
    <div class="flex flex-col gap-4">
      {#each groups as g (g.id)}
        <section>
          <h3 class="mb-1 text-sm font-medium {g.id === 'late' ? 'text-destructive' : 'text-muted-foreground'}">{g.label} <span class="font-normal">{g.items.length}</span></h3>
          {#each g.items as t (t.id)}
            {@const w = forWhat(t)}
            <div class="flex items-center gap-3 border-b py-1.5 text-sm last:border-b-0">
              <Checkbox checked={t.done} aria-label="Lest: {t.title}" onCheckedChange={() => ontoggle(t)} />
              <span class="min-w-0 flex-1 truncate" class:line-through={t.done} class:text-muted-foreground={t.done}>{t.title}</span>
              {#if w}
                <Button variant="outline" size="xs" class="max-w-[260px] rounded-full" title="Iftaħ fil-Kalendarju" onclick={() => onopen(t)}><span class="size-2 shrink-0 rounded-sm" style:background={w.color}></span><span class="text-muted-foreground">{w.kind}</span><span class="truncate">{w.text}</span></Button>
              {:else}
                <Badge variant="outline" class="text-muted-foreground">Ġenerali</Badge>
              {/if}
              {#if t.owner}<span class="text-muted-foreground text-xs">{t.owner}</span>{/if}
              <span class="min-w-9 text-right font-mono text-xs {isLate(t, today) ? 'text-destructive font-semibold' : 'text-muted-foreground'}">{t.due ? short(t.due) : ''}</span>
              <Button variant="ghost" size="icon-xs" aria-label="Neħħi {t.title}" onclick={() => onremove(t)}><XIcon /></Button>
            </div>
          {/each}
        </section>
      {:else}
        <Empty.Root><Empty.Header><Empty.Description>Xejn x’tagħmel. Żid kompitu hawn fuq, jew minn ġewwa post, avveniment jew kampanja.</Empty.Description></Empty.Header></Empty.Root>
      {/each}
    </div>
  </div>
</div>
