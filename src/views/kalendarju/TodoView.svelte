<script>
  // The To-do tab: every task of the calendar in one list, tied to a post, an event or a campaign
  // (or general). Late, today, this week, later, done. A row says what it is for; clicking that opens
  // it in the calendar.
  import Icon from '../../components/Icon.svelte';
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

<div class="td">
  <form class="add" onsubmit={submit}>
    <input class="input grow" bind:value={title} placeholder="X’hemm x’isir? (eż. Ħu r-ritratti tal-festa)" aria-label="Kompitu ġdid" maxlength="120" />
    <select class="select" value={link} onchange={(e) => pickLink(e.currentTarget.value)} aria-label="Marbut ma’">
      <option value="">Ġenerali</option>
      {#if openSlots.length}<optgroup label="Posts">{#each openSlots as s (s.id)}<option value={`slot:${s.id}`}>{short(s.day)} · {s.title}</option>{/each}</optgroup>{/if}
      {#if upcomingEvents.length}<optgroup label="Avvenimenti">{#each upcomingEvents as e (e.id)}<option value={`event:${e.id}`}>{short(dayOf(e.start))} · {e.title}</option>{/each}</optgroup>{/if}
      {#if liveCampaigns.length}<optgroup label="Kampanji">{#each liveCampaigns as c (c.id)}<option value={`campaign:${c.id}`}>{c.name}</option>{/each}</optgroup>{/if}
    </select>
    <input class="input" type="date" bind:value={due} aria-label="Lest sa" />
    <input class="input who" list="td-owners" bind:value={who} placeholder="Min" aria-label="Min jagħmlu" maxlength="60" />
    <datalist id="td-owners">{#each owners as o}<option value={o}></option>{/each}</datalist>
    <button class="btn primary" type="submit"><Icon name="plus" size={15} />Żid</button>
  </form>

  {#if owners.length}
    <div class="filter">
      <button type="button" class="chip" aria-pressed={!mine} onclick={() => (mine = '')}>Kollha</button>
      {#each owners as o}<button type="button" class="chip" aria-pressed={mine === o} onclick={() => (mine = mine === o ? '' : o)}>{o}</button>{/each}
    </div>
  {/if}

  <div class="groups">
    {#each groups as g (g.id)}
      <section>
        <h3 class:late={g.id === 'late'}>{g.label} <span class="muted">{g.items.length}</span></h3>
        {#each g.items as t (t.id)}
          {@const w = forWhat(t)}
          <div class="row" class:done={t.done}>
            <input type="checkbox" checked={t.done} aria-label="Lest: {t.title}" onchange={() => ontoggle(t)} />
            <span class="tt">{t.title}</span>
            {#if w}
              <button type="button" class="for" onclick={() => onopen(t)} title="Iftaħ fil-Kalendarju"><span class="sw" style:background={w.color}></span><span class="k">{w.kind}</span> {w.text}</button>
            {:else}
              <span class="for gen">Ġenerali</span>
            {/if}
            {#if t.owner}<span class="own">{t.owner}</span>{/if}
            <span class="due" class:late={isLate(t, today)}>{t.due ? short(t.due) : ''}</span>
            <button class="x" type="button" aria-label="Neħħi {t.title}" onclick={() => onremove(t)}><Icon name="x" size={13} /></button>
          </div>
        {/each}
      </section>
    {:else}
      <p class="muted empty">Xejn x’tagħmel. Żid kompitu hawn fuq, jew minn ġewwa post, avveniment jew kampanja.</p>
    {/each}
  </div>
</div>

<style>
  .td { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; overflow: hidden; }
  .add { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .add .grow { flex: 1 1 220px; min-width: 160px; }
  .add .select { max-width: 200px; }
  .who { width: 90px; }
  .filter { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip { all: unset; cursor: pointer; font-size: 12px; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--line); color: var(--lg-muted); }
  .chip[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--lg-accent); color: var(--fg); }
  .groups { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--lg-card); padding: 8px 12px 12px; }
  h3 { margin: 8px 0 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--lg-muted); }
  h3.late { color: var(--danger-fg, #b42318); }
  .row { display: flex; align-items: center; gap: 10px; padding: 5px 0; font-size: 13.5px; border-bottom: 1px solid var(--line); }
  .row:last-child { border-bottom: 0; }
  .row.done .tt { text-decoration: line-through; color: var(--lg-muted); }
  .tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .for { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); }
  .for:hover { background: var(--hover); }
  .for.gen { color: var(--lg-muted); cursor: default; }
  .for.gen:hover { background: none; }
  .for .k { color: var(--lg-muted); font-size: 10.5px; text-transform: uppercase; }
  .sw { width: 9px; height: 9px; border-radius: 3px; flex-shrink: 0; }
  .own { font-size: 12px; color: var(--lg-muted); }
  .due { font-family: var(--font-mono); font-size: 11.5px; color: var(--lg-muted); min-width: 34px; text-align: right; }
  .due.late { color: var(--danger-fg, #b42318); font-weight: 600; }
  .x { all: unset; cursor: pointer; color: var(--lg-muted); padding: 2px; }
  .x:hover { color: var(--danger-fg, #b42318); }
  .empty { padding: 24px; text-align: center; }
</style>
