<script>
  // Kalendarju: our own calendar, kept on this computer (see kalendarju/). Events, and each
  // event's page (kalendarju/EventPage.svelte). Campaign planning: campaigns (date ranges with a
  // weekly post target, CampaignPage / PlanView), planned posts ("slots", SlotForm) with a status
  // you set by hand (the last one, Ippubblikat, means it went out), and empty days flagged.
  import { untrack } from 'svelte';
  import { keys } from '../lib/platform.js';
  import Icon from '../components/Icon.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import { Separator } from '$lib/components/ui/separator/index.js';
  import * as Select from '$lib/components/ui/select/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import { Plus, Send, ChevronLeft, ChevronRight, Video, Image } from '@lucide/svelte';
  import MonthGrid from './kalendarju/MonthGrid.svelte';
  import TimeGrid from './kalendarju/TimeGrid.svelte';
  import AgendaList from './kalendarju/AgendaList.svelte';
  import EventPage from './kalendarju/EventPage.svelte';
  import SlotForm from './kalendarju/SlotForm.svelte';
  import CampaignForm from './kalendarju/CampaignForm.svelte';
  import CampaignPage from './kalendarju/CampaignPage.svelte';
  import PlanView from './kalendarju/PlanView.svelte';
  import TodoView from './kalendarju/TodoView.svelte';
  import { isQueued } from './kalendarju/scheduling.js';
  import PostNowDialog from './kalendarju/PostNowDialog.svelte';
  import { campaignsOn, campaignWeeks, defaultCampaign, slotTimes, movedSlot, emptyDays, dueOf, STATUS_NAMES, FORMATS, formatOf } from './kalendarju/campaigns.js';
  import { app, toast, go, ls } from '../lib/app.svelte.js';
  import { server } from '../lib/server/session.svelte.js';
  import { KALENDARJU_SERVER, POSTNOW } from '../strings.js';
  import { DAYS_LONG, MONTHS, MONTHS_SHORT } from '../lib/format.js';
  import { MONTHS_SHORT as MS } from '../lib/format.js';
  import { todosFor, counts, linkFields } from './kalendarju/todos.js';
  import { cal, VIEWS, today, load, rangeFor, setView, step, eventColor, createEvent, updateEvent, removeEvent,
    setCampaignFilter, campaignOf, createCampaign, updateCampaign, removeCampaign, createSlot, updateSlot, removeSlot, createTodo, updateTodo, removeTodo } from './kalendarju/calendar.svelte.js';
  import { STORAGE_KEY as CAL_KEY } from './kalendarju/local-store.js';
  import { withUndo } from '../lib/undo.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Kbd } from '$lib/components/ui/kbd/index.js';
  import XIcon from '@lucide/svelte/icons/x';
  import { keyIntent, autofocus, required } from '../lib/formkeys.js';
  import { anyModalOpen } from '../components/Modal.svelte';
  import { addDays, addMonths, mondayOf, monthGrid, occurrences, moved, shiftWall, wallOf, dayOf, timeOf, weekday } from './kalendarju/model.js';

  let { active } = $props();

  // One read when the source changes (profile, sign-in) or the screen is opened, never two at once.
  let readFor = '';
  $effect(() => {
    const now = `${app.profileId}|${server.signedIn}`;
    if (!active && now === readFor) return;
    readFor = now;
    untrack(load);
  });

  // ── What is on screen ─────────────────────────────────────────────────────
  const range = $derived(rangeFor(cal.view, cal.day));
  const todayStr = $derived.by(() => { active; return today(); });
  const weeks = $derived(monthGrid(cal.day));
  const days = $derived(cal.view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(mondayOf(cal.day), i)) : [cal.day]);

  // ── Campaign filter (header) ──
  const filterC = $derived(cal.campaign ? campaignOf(cal.campaign) : null);
  const shownCampaigns = $derived(filterC ? [filterC] : cal.campaigns);
  const slotColor = (s) => campaignOf(s.campaign)?.color || '#8A8379';
  // Posts are the main thing on the calendar. A Poster / Video filter narrows to one format
  // (events are hidden while it is on).
  let formatFilter = $state(ls.get('banditur_cal_format', ''));
  const formatCount = (f) => cal.slots.filter((s) => formatOf(s.category) === f).length;
  const slotItem = (s) => ({ key: `slot:${s.id}`, kind: 'slot', ref: s, title: s.title, color: slotColor(s), ...slotTimes(s), first: s.day, last: s.day, movable: true, status: STATUS_NAMES[s.status], format: formatOf(s.category), finished: s.status === 'done', tasks: counts(cal.todos, 'slot', s.id) });
  const slotItems = $derived(cal.slots.filter((s) => s.day >= range[0] && s.day < range[1] && (!filterC || s.campaign === filterC.id) && (!formatFilter || formatOf(s.category) === formatFilter)).map(slotItem));
  const eventItems = $derived(
    formatFilter ? [] : occurrences(cal.events.filter((e) => (!filterC || e.campaign === filterC.id)), range[0], range[1]).map((o) => ({
      key: o.key, kind: 'event', ref: o, title: o.event.title, color: eventColor(o.event), start: o.start, end: o.end, allDay: o.allDay, first: o.first, last: o.last, movable: true, repeat: !!o.event.repeat,
    })),
  );
  const items = $derived(
    [...eventItems, ...slotItems].sort((a, b) => (a.allDay === b.allDay ? (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) : a.allDay ? -1 : 1)),
  );
  const dayItems = $derived(items.filter((i) => i.first <= cal.day && cal.day <= i.last));
  // Days with something planned (any status), for weekly counts and gaps. A campaign counts only
  // the planned posts linked to it, whatever the date.
  const dated = $derived(cal.slots.map((s) => s.day));
  const datedFor = (c) => cal.slots.filter((s) => s.campaign === c.id).map((s) => s.day);
  const gaps = $derived.by(() => {
    const out = new Set();
    // Only in weeks below the campaign's target (no target, no marks): an empty day is fine
    // when the week already has enough.
    for (const c of shownCampaigns) {
      if (!c.target) continue;
      const mine = datedFor(c);
      const short = new Set(campaignWeeks(c, mine).filter((w) => w.short).map((w) => w.week));
      for (const d of emptyDays(c, mine, todayStr)) if (d >= range[0] && d < range[1] && short.has(mondayOf(d))) out.add(d);
    }
    return out;
  });

  const title = $derived.by(() => {
    const d = cal.day, m = (s) => MONTHS[+s.slice(5, 7) - 1];
    if (cal.view === 'day') return `${+d.slice(8)} ${MONTHS_SHORT[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
    if (cal.view === 'plan') {
      const a = d.slice(0, 7) + '-01', b = addMonths(a, 2);
      return `${MS[+a.slice(5, 7) - 1]} – ${MS[+b.slice(5, 7) - 1]} ${b.slice(0, 4)}`;
    }
    if (cal.view === 'week') {
      const a = days[0], b = days[6];
      const ma = MONTHS_SHORT[+a.slice(5, 7) - 1], mb = MONTHS_SHORT[+b.slice(5, 7) - 1];
      if (a.slice(0, 4) !== b.slice(0, 4)) return `${+a.slice(8)} ${ma} ${a.slice(0, 4)} – ${+b.slice(8)} ${mb} ${b.slice(0, 4)}`;
      return ma === mb ? `${+a.slice(8)}–${+b.slice(8)} ${mb} ${b.slice(0, 4)}` : `${+a.slice(8)} ${ma} – ${+b.slice(8)} ${mb} ${b.slice(0, 4)}`;
    }
    return `${m(d)} ${d.slice(0, 4)}`;
  });

  // ── Actions ───────────────────────────────────────────────────────────────
  const pick = (d) => { cal.day = d; closePanels(); };
  /** Close whatever the side panel shows, back to the selected day. */
  function closePanels() { inspector = null; page = null; slotForm = null; campaignForm = null; campPage = ''; }
  // The event whose page is open in the side panel (a repeating event: its series).
  let page = $state(null);
  const pageEvent = $derived(page ? cal.events.find((e) => e.id === page) || null : null);
  $effect(() => {
    if (!active || !cal.focus) return;
    const id = cal.focus;
    cal.focus = '';
    untrack(async () => {
      let e = cal.events.find((x) => x.id === id);
      if (!e) { await load(); e = cal.events.find((x) => x.id === id); }
      if (e) { cal.day = dayOf(e.start); closePanels(); page = e.id; }
    });
  });
  function openItem(it) {
    if (it.kind === 'slot') { openSlot(it.ref); return; }
    closePanels();
    page = it.ref.event.id;
  }
  async function moveItem(it, dDays, dMin) {
    try {
      if (it.kind === 'event') {
        await updateEvent(it.ref.event.id, moved(it.ref.event, dDays, dMin));
        return;
      }
      if (it.kind === 'slot') {
        await updateSlot(it.ref.id, movedSlot(it.ref, dDays, dMin));
        return;
      }
    } catch (e) { toast(e.message, 'error'); }
  }
  // ── Saving an open form ───────────────────────────────────────────────────
  // Refused because someone else changed the same field: the form stays open and saving it again keeps
  // this version (the message says so). Keyed by the revision the form was opened with.
  const refused = new Set();
  async function saveOpen(update, id, fields, revision) {
    const form = `${id}@${revision}`;
    try { return await update(id, { ...fields, revision }, { overwrite: refused.has(form) }); }
    catch (e) { if (e.status === 409) refused.add(form); throw e; }
  }
  // ── Event form ────────────────────────────────────────────────────────────
  let inspector = $state(null);
  let saving = false;
  function openCreate(day = cal.day, minutes = 19 * 60) {
    const start = wallOf(day, minutes);
    cal.day = day;
    closePanels();
    titleErr = '';
    inspector = { mode: 'create', id: null, revision: null, title: '', allDay: false, start, location: '', description: '', freq: '', interval: 1, until: '', campaign: filterC?.id || defaultCampaign(cal.campaigns, day) };
  }
  function openEdit(e) {
    cal.day = dayOf(e.start);
    closePanels();
    titleErr = '';
    inspector = { mode: 'edit', id: e.id, revision: e.revision, title: e.title, allDay: e.allDay, start: e.start, location: e.location || '', description: e.description || '', freq: e.repeat?.freq || '', interval: e.repeat?.interval || 1, until: e.repeat?.until || '', campaign: e.campaign || '' };
  }
  // An event has one time (like a post); the grids show it as a short block.
  const SLOT = 30;
  const setDate = (d) => { if (d) inspector.start = inspector.allDay ? d : `${d}T${timeOf(inspector.start) || '09:00'}`; };
  const setTime = (t) => { if (t) inspector.start = `${dayOf(inspector.start)}T${t}`; };
  function toggleAllDay(on) {
    const d = dayOf(inspector.start);
    inspector.allDay = on;
    inspector.start = on ? d : wallOf(d, 9 * 60);
  }
  let titleErr = $state('');
  /** Esc closes the side panel, ⌘↵ saves its form (when one is open). */
  function panelKeys(e) {
    if (!active || anyModalOpen()) return;
    const intent = keyIntent(e);
    if (!intent) return;
    if (intent === 'close') {
      if (!(slotForm || campaignForm || campPage || inspector || page)) return;
      if (e.defaultPrevented || e.target?.closest?.('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      closePanels();
      return;
    }
    if (intent === 'save' && (slotForm || campaignForm || inspector)) {
      e.preventDefault();
      document.querySelector('.cal .side form')?.requestSubmit();
    }
  }
  async function save() {
    if (saving) return;
    const i = inspector;
    titleErr = required(i.title, 'It-titlu huwa meħtieġ.');
    if (titleErr) { document.getElementById('ev-title')?.focus(); return; }
    const body = { title: i.title, allDay: i.allDay, start: i.start, end: i.allDay ? addDays(dayOf(i.start), 1) : shiftWall(i.start, SLOT), location: i.location, description: i.description, repeat: i.freq ? { freq: i.freq, interval: i.interval, until: i.until || null } : null, campaign: i.campaign || '' };
    saving = true;
    try {
      if (i.mode === 'edit') await saveOpen(updateEvent, i.id, body, i.revision);
      else page = (await createEvent(body))?.id || null;
      toast(i.mode === 'edit' ? 'Avveniment issejvjat.' : 'Avveniment miżjud.', 'ok');
      cal.day = dayOf(body.start);
      inspector = null;
    } catch (e) { toast(e.message, 'error'); }
    finally { saving = false; }
  }
  /** Delete now, Undo in the toast. While signed in the delete lands on the server (an undo of a
   *  server row would mean recreating it, so no Undo is offered there); the remove itself reads
   *  the lists again. */
  const deleting = (message, change) => (server.signedIn
    ? Promise.resolve().then(change)
    : withUndo(CAL_KEY, message, change, load));
  async function remove() {
    const id = inspector.id, series = !!inspector.freq;
    try {
      await deleting(series ? 'Is-sensiela tħassret.' : 'Avveniment imħassar.', () => removeEvent(id));
      inspector = null;
      page = null;
    } catch (e) { toast(e.message, 'error'); }
  }

  // ── Planned posts (slots) ─────────────────────────────────────────────────
  let slotForm = $state(null); // the slot being edited (a copy), or null
  let slotKey = $state(0);
  const SLOT_FIELDS = ['title', 'day', 'time', 'platforms', 'status', 'campaign', 'event', 'notes', 'owner', 'due', 'category', 'caption', 'media_url', 'media_name'];
  const slotFields = (f) => Object.fromEntries(SLOT_FIELDS.map((k) => [k, f[k]]));
  function openSlot(s) { closePanels(); cal.day = s.day; slotForm = { ...s }; slotKey++; }
  function newSlot(day = cal.day) {
    if (cal.view === 'todo') setView('month'); // the post form lives beside the calendar
    closePanels();
    cal.day = day;
    const ev = occurrences(cal.events, day, addDays(day, 1))[0]?.event;
    slotForm = { id: '', title: '', day, time: '', platforms: ['fb', 'ig'], status: 'idea', campaign: filterC?.id || ev?.campaign || defaultCampaign(cal.campaigns, day), event: ev?.id || '', notes: '', owner: '', due: '', category: '', caption: '', media_url: '', media_name: '' };
    slotKey++;
  }
  /** "Poste issa": a new post for today; its form has the Poste issa action. */
  function postNowStart() { newSlot(todayStr); }
  let postingSlot = $state(null); // the saved post whose "where to post" dialog is open
  async function postNowSlot(f) {
    const s = await storeSlot(f);
    if (!s) return;
    cal.day = s.day;
    slotForm = null;
    if (!server.signedIn) { toast(POSTNOW.signin, 'error'); return; }
    postingSlot = s;
  }
  /** Save the form; returns the saved slot (or null after an error toast). */
  async function storeSlot(f, extra = {}) {
    try {
      return f.id ? await saveOpen(updateSlot, f.id, { ...slotFields(f), ...extra }, f.revision) : await createSlot({ ...slotFields(f), ...extra });
    } catch (e) { toast(e.message, 'error'); return null; }
  }
  async function saveSlot(f) {
    const s = await storeSlot(f);
    if (!s) return;
    toast(f.id ? 'Post ippjanat issejvjat.' : 'Post ippjanat miżjud.', 'ok');
    cal.day = s.day;
    slotForm = null;
  }
  async function removeSlotNow() {
    const s = slotForm;
    try {
      await deleting('Il-post ippjanat tħassar.', () => removeSlot(s.id));
      slotForm = null;
    } catch (e) { toast(e.message, 'error'); }
  }
  // ── To-dos ────────────────────────────────────────────────────────────────
  /** A task tied to a post, event or campaign ('' = general). */
  function addTodoFor(kind, id, input) {
    Promise.resolve().then(() => createTodo({ ...input, ...linkFields(kind, id) })).catch((e) => toast(e.message, 'error'));
  }
  function toggleTodo(t) {
    Promise.resolve().then(() => updateTodo(t.id, { done: !t.done, revision: t.revision })).catch((e) => toast(e.message, 'error'));
  }
  const removeTodoNow = (t) => deleting('Il-kompitu tneħħa.', () => removeTodo(t.id)).catch((e) => toast(e.message, 'error'));
  const todoProps = (kind, id) => ({
    todos: todosFor(cal.todos, kind, id), today: todayStr,
    onaddtodo: (title) => addTodoFor(kind, id, { title, due: kind === 'slot' ? dueOf(cal.slots.find((s) => s.id === id) || { day: '' }) : kind === 'event' ? dayOf(cal.events.find((e) => e.id === id)?.start || '') : '' }),
    ontoggletodo: toggleTodo, onremovetodo: removeTodoNow,
  });
  /** Open what a task is tied to, in the calendar. */
  function openTodoTarget(t) {
    const kind = t.slot ? 'slot' : t.event ? 'event' : t.campaign ? 'campaign' : '';
    if (kind === 'slot') { const s = cal.slots.find((x) => x.id === t.slot); if (s) { setView('month'); openSlot(s); } }
    else if (kind === 'event') { const e = cal.events.find((x) => x.id === t.event); if (e) { setView('month'); cal.day = dayOf(e.start); closePanels(); page = e.id; } }
    else if (kind === 'campaign') { const c = campaignOf(t.campaign); if (c) { setView('month'); openCampaign(c); } }
  }
  const usedOwners = $derived([...new Set([...cal.slots, ...cal.todos].map((s) => s.owner).filter(Boolean))].sort());
  const usedTypes = $derived([...new Set(cal.slots.map((s) => s.category).map((c) => (c || '').trim()).filter(Boolean))]);
  // Home asks for a planned post to be opened.
  $effect(() => {
    if (!active || !cal.focusSlot) return;
    const id = cal.focusSlot;
    cal.focusSlot = '';
    untrack(async () => {
      let sl = cal.slots.find((x) => x.id === id);
      if (!sl) { await load(); sl = cal.slots.find((x) => x.id === id); }
      if (sl) openSlot(sl);
    });
  });
  const daySlots = $derived(cal.slots.filter((s) => s.day === cal.day && (!filterC || s.campaign === filterC.id) && (!formatFilter || formatOf(s.category) === formatFilter)).sort((a, b) => (a.time < b.time ? -1 : 1)));

  // ── Campaigns ─────────────────────────────────────────────────────────────
  let campaignForm = $state(null);
  let campKey = $state(0);
  let campPage = $state(''); // the campaign whose page is open
  const campPageC = $derived(campPage ? campaignOf(campPage) : null);
  const PALETTE = ['#C2410C', '#0F766E', '#6D28D9', '#B45309', '#4D7C0F', '#BE185D', '#15803D'];
  function newCampaign(from = cal.day) {
    closePanels();
    campaignForm = { id: '', name: '', color: PALETTE[cal.campaigns.length % PALETTE.length], from, to: addDays(from, 27), target: 3, goal: '', notes: '' };
    campKey++;
  }
  function editCampaign(c) { closePanels(); campaignForm = { ...c }; campKey++; }
  function openCampaign(c) { closePanels(); campPage = c.id; }
  async function saveCampaign(f) {
    const fields = { name: f.name, color: f.color, from: f.from, to: f.to, target: f.target, goal: f.goal, notes: f.notes };
    try {
      const c = f.id ? await saveOpen(updateCampaign, f.id, fields, f.revision) : await createCampaign(fields);
      toast(f.id ? 'Kampanja issejvjata.' : 'Kampanja miżjuda.', 'ok');
      closePanels();
      campPage = c.id;
    } catch (e) { toast(e.message, 'error'); }
  }
  async function removeCampaignNow() {
    const c = campaignForm;
    try {
      await deleting(`Il-kampanja "${c.name}" tħassret. L-avvenimenti u l-posts ippjanati tagħha jibqgħu, mingħajr kampanja.`, () => removeCampaign(c.id));
      closePanels();
    } catch (e) { toast(e.message, 'error'); }
  }
  const toggleFilter = (id) => setCampaignFilter(cal.campaign === id ? '' : id);
  // Side list: running and coming campaigns first; finished ones folded away.
  let showPast = $state(false);
  const currentCampaigns = $derived([...cal.campaigns].filter((c) => c.to >= todayStr).sort((a, b) => (a.from < b.from ? -1 : 1)));
  const pastCampaigns = $derived([...cal.campaigns].filter((c) => c.to < todayStr).sort((a, b) => (a.to < b.to ? 1 : -1)));
  const shortDay = (d) => `${+d.slice(8)} ${MS[+d.slice(5, 7) - 1]}`;
  const goTo = (d, view) => { cal.day = d; if (view) setView(view); };

  const dayEvents = $derived(dayItems.filter((i) => i.kind === 'event'));
</script>

<svelte:window onkeydown={panelKeys} />

<div class="cal bg-[var(--sc-bg)]">
  <section class="main">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      {#if cal.view !== 'todo'}<h1 class="mr-auto text-xl font-semibold tracking-tight" title={title}>{title}</h1>{:else}<h1 class="mr-auto text-xl font-semibold tracking-tight">To-do</h1>{/if}
      {#if cal.view !== 'todo'}
        <div class="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Ta' qabel" onclick={() => step(-1)}><ChevronLeft /></Button>
          <Button variant="outline" onclick={() => (cal.day = today())}>Illum</Button>
          <Button variant="outline" size="icon" aria-label="Li jmiss" onclick={() => step(1)}><ChevronRight /></Button>
        </div>
      {/if}
      <div class="flex items-center gap-2">
        {#if cal.view !== 'todo'}<Button variant="outline" onclick={() => openCreate()}><Plus />Avveniment</Button>{/if}
        <Button variant="outline" onclick={() => newSlot()} title="Ippjana post: idea, abbozz jew lest"><Plus />Post</Button>
        <Button onclick={() => postNowStart()} title="Oħloq post u ppubblikah minnufih (jeħtieġ li tkun dħalt fis-server)"><Send />Poste issa</Button>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Tabs.Root value={cal.view} onValueChange={(v) => v && setView(v)}>
        <Tabs.List aria-label="Veduta">
          {#each VIEWS.filter(([v]) => v !== 'todo') as [v, label]}<Tabs.Trigger value={v}>{label}</Tabs.Trigger>{/each}
          <Tabs.Trigger value="todo" title="Kompiti marbutin mal-kalendarju (mhux fil-kalendarju nnifsu)">To-do</Tabs.Trigger>
        </Tabs.List>
      </Tabs.Root>
      {#if cal.view !== 'todo'}
        <span class="flex-1"></span>
        {#if cal.campaigns.length}
          <Select.Root type="single" value={filterC?.id || 'all'} onValueChange={(v) => setCampaignFilter(v === 'all' ? '' : v)}>
            <Select.Trigger class="w-44" aria-label="Kampanja">{filterC ? filterC.name : 'Kampanji kollha'}</Select.Trigger>
            <Select.Content portalProps={{ to: '#sc-portal' }}>
              <Select.Item value="all" label="Kampanji kollha">Kampanji kollha</Select.Item>
              {#each cal.campaigns as c (c.id)}<Select.Item value={c.id} label={c.name}>{c.name}</Select.Item>{/each}
            </Select.Content>
          </Select.Root>
        {/if}
        <ToggleGroup.Root type="single" variant="outline" aria-label="Format" value={formatFilter} onValueChange={(v) => { formatFilter = v || ''; ls.set('banditur_cal_format', formatFilter); }}>
          {#each FORMATS as [f, label]}
            <ToggleGroup.Item value={f} title="Uri biss {label.toLowerCase()}s ({formatCount(f)})">{#if f === 'video'}<Video />{:else}<Image />{/if}{label}</ToggleGroup.Item>
          {/each}
        </ToggleGroup.Root>
      {/if}
    </div>
    {#if cal.view === 'todo'}
      <div class="todo"><TodoView todos={cal.todos} slots={cal.slots} events={cal.events} campaigns={cal.campaigns} today={todayStr} owners={usedOwners}
        onadd={(input) => { createTodo(input).catch((e) => toast(e.message, 'error')); }} ontoggle={toggleTodo} onremove={removeTodoNow} onopen={openTodoTarget} /></div>
    {:else}
    {#if cal.loading}<p class="text-muted-foreground text-sm" role="status">{KALENDARJU_SERVER.loading}</p>{/if}
    {#if cal.error}<div><Alert.Root variant="destructive" role="status"><Alert.Description>{cal.error}</Alert.Description></Alert.Root></div>{/if}
    {#if filterC}<div><Alert.Root role="status"><Alert.Description class="flex items-center gap-2"><span class="size-2.5 shrink-0 rounded-sm" style:background={filterC.color}></span><span>Qed turi biss <b class="text-foreground">{filterC.name}</b> ({shortDay(filterC.from)} – {shortDay(filterC.to)}).</span><Button variant="link" size="sm" class="ml-auto h-auto px-0" onclick={() => setCampaignFilter('')}>Uri kollox</Button></Alert.Description></Alert.Root></div>{/if}
    {#if cal.view === 'month'}
      <MonthGrid {weeks} day={cal.day} today={todayStr} month={cal.day.slice(0, 7)} {items} {gaps} onselect={pick} onopen={openItem} onmove={moveItem} />
    {:else if cal.view === 'plan'}
      <PlanView from={range[0]} to={range[1]} campaigns={shownCampaigns} {dated} {datedFor} today={todayStr} onopen={openCampaign} onpick={goTo} oncreate={() => newCampaign()} />
    {:else if cal.view === 'list'}
      <AgendaList from={range[0]} to={range[1]} {items} today={todayStr} onopen={openItem} onselect={pick} />
    {:else}
      <TimeGrid {days} {items} today={todayStr} selected={cal.day} onselect={pick} onopen={openItem} onmove={moveItem} oncreate={(d, m) => openCreate(d, m)} />
    {/if}
    <p class="foot text-muted-foreground text-sm">Ħin ta’ Malta · {server.signedIn ? KALENDARJU_SERVER.server_hint : KALENDARJU_SERVER.local_hint}</p>
    {/if}
  </section>

  {#if cal.view !== 'todo'}
  <aside class="side bg-background text-foreground p-0.5" aria-label="Il-jum magħżul">
    {#if slotForm}
      {#key slotKey}
        <SlotForm value={slotForm} campaigns={cal.campaigns} events={cal.events} owners={usedOwners} categories={usedTypes} onsave={saveSlot} onpostnow={postNowSlot} onremove={removeSlotNow} onclose={() => (slotForm = null)} {...todoProps('slot', slotForm.id)} />
      {/key}
    {:else if campaignForm}
      {#key campKey}
        <CampaignForm value={campaignForm} onsave={saveCampaign} onremove={removeCampaignNow} onclose={() => (campaignForm = null)} />
      {/key}
    {:else if campPageC}
      <CampaignPage campaign={campPageC} slots={cal.slots} events={cal.events} today={todayStr} filtered={cal.campaign === campPageC.id}
        onedit={() => editCampaign(campPageC)} onclose={() => (campPage = '')} onfilter={() => toggleFilter(campPageC.id)}
        onpick={(d, v) => { goTo(d, v); }} onnewslot={(d) => newSlot(d)} onopenslot={openSlot} {...todoProps('campaign', campPageC.id)} />
    {:else if inspector}
      <form onsubmit={(e) => { e.preventDefault(); save(); }}>
        <Field.Group class="gap-4">
          <div class="flex items-center justify-between gap-2"><h2 class="text-base font-semibold tracking-tight">{inspector.mode === 'create' ? 'Avveniment ġdid' : 'Editja l-avveniment'}</h2>
            <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={() => (inspector = null)}><XIcon /></Button></div>
          <Field.Field data-invalid={titleErr ? 'true' : undefined}><Field.Label for="ev-title">Titlu</Field.Label>
            <Input id="ev-title" {@attach autofocus} bind:value={inspector.title} aria-invalid={titleErr ? 'true' : undefined} aria-describedby={titleErr ? 'ev-title-err' : undefined} oninput={() => (titleErr = '')} />
            {#if titleErr}<Field.Error id="ev-title-err">{titleErr}</Field.Error>{/if}</Field.Field>
          <Field.Field orientation="horizontal"><Checkbox id="ev-allday" checked={inspector.allDay} onCheckedChange={(v) => toggleAllDay(v)} /><Field.Label for="ev-allday" class="font-normal">Il-jum kollu</Field.Label></Field.Field>
          <div class="grid grid-cols-2 gap-2">
            <Field.Field><Field.Label for="ev-s">Jum</Field.Label><Input id="ev-s" type="date" value={dayOf(inspector.start)} onchange={(e) => setDate(e.currentTarget.value)} /></Field.Field>
            {#if !inspector.allDay}<Field.Field><Field.Label for="ev-t">Ħin</Field.Label><Input id="ev-t" type="time" value={timeOf(inspector.start)} onchange={(e) => setTime(e.currentTarget.value)} /></Field.Field>{/if}
          </div>
          <Field.Field><Field.Label for="ev-r">Jirrepeti</Field.Label>
            <NativeSelect.Root id="ev-r" class="w-full" bind:value={inspector.freq}>
              <NativeSelect.Option value="">Le</NativeSelect.Option><NativeSelect.Option value="daily">Kuljum</NativeSelect.Option><NativeSelect.Option value="weekly">Kull ġimgħa</NativeSelect.Option><NativeSelect.Option value="monthly">Kull xahar</NativeSelect.Option><NativeSelect.Option value="yearly">Kull sena</NativeSelect.Option>
            </NativeSelect.Root></Field.Field>
          {#if inspector.freq}
            <div class="grid grid-cols-2 gap-2">
              <Field.Field><Field.Label for="ev-i">Kull</Field.Label><Input id="ev-i" type="number" min="1" max="30" bind:value={inspector.interval} /></Field.Field>
              <Field.Field><Field.Label for="ev-u">Sa</Field.Label><Input id="ev-u" type="date" bind:value={inspector.until} /></Field.Field>
            </div>
          {/if}
          {#if cal.campaigns.length}
            <Field.Field><Field.Label for="ev-camp">Kampanja</Field.Label>
              <NativeSelect.Root id="ev-camp" class="w-full" bind:value={inspector.campaign}>
                <NativeSelect.Option value="">L-ebda</NativeSelect.Option>
                {#each cal.campaigns as c (c.id)}<NativeSelect.Option value={c.id}>{c.name}</NativeSelect.Option>{/each}
              </NativeSelect.Root></Field.Field>
          {/if}
          <Field.Field><Field.Label for="ev-loc">Fejn</Field.Label><Input id="ev-loc" bind:value={inspector.location} /></Field.Field>
          <Field.Field><Field.Label for="ev-desc">Noti</Field.Label><Textarea id="ev-desc" rows={3} bind:value={inspector.description} /></Field.Field>
          <div class="flex flex-wrap items-center gap-2">
            <Button type="submit">Issejvja <Kbd class="bg-primary-foreground/15 text-primary-foreground">{keys('⌘↵')}</Kbd></Button>
            <Button variant="outline" onclick={() => (inspector = null)}>Ikkanċella</Button>
            {#if inspector.mode === 'edit'}<span class="flex-1"></span><Button variant="ghost" class="text-destructive" onclick={remove}>Ħassar</Button>{/if}
          </div>
        </Field.Group>
      </form>
    {:else if pageEvent}
      <EventPage event={pageEvent} onedit={() => openEdit(pageEvent)} onclose={() => (page = null)} {...todoProps('event', pageEvent.id)} />
    {:else}
      <div class="grid gap-5">
        <div class="grid gap-2">
          <p class="text-muted-foreground text-sm">{DAYS_LONG[(weekday(cal.day) + 0) % 7]}</p>
          <h2 class="text-base font-semibold tracking-tight">{+cal.day.slice(8)} ta' {MONTHS[+cal.day.slice(5, 7) - 1]}</h2>
          <div class="flex flex-wrap gap-1.5">
            {#each campaignsOn(cal.campaigns, cal.day) as c (c.id)}
              <Badge variant="outline" class="cursor-pointer gap-1.5" role="button" tabindex="0" onclick={() => openCampaign(c)} onkeydown={(e) => e.key === 'Enter' && openCampaign(c)}><span class="size-2 rounded-full" style:background={c.color}></span>{c.name}</Badge>
            {/each}
          </div>
          {#if gaps.has(cal.day)}<Alert.Root><Alert.Description>Xejn ippjanat għal dan il-jum, u l-ġimgħa għadha taħt il-mira tal-kampanja.</Alert.Description></Alert.Root>{/if}
        </div>

        <div class="grid gap-1">
          <h3 class="text-muted-foreground text-sm font-medium">Avvenimenti</h3>
          {#each dayEvents as it (it.key)}
            <Button variant="ghost" class="h-auto w-full justify-start gap-3 py-2 text-left font-normal" onclick={() => openItem(it)}>
              <span class="h-8 w-1 shrink-0 rounded-full" style:background={it.color}></span>
              <span class="grid min-w-0 gap-0.5"><span class="truncate text-sm font-medium">{it.title}</span><span class="text-muted-foreground font-mono text-xs">{it.allDay ? 'Il-jum kollu' : timeOf(it.start)}{it.repeat ? ' · ↻' : ''}</span></span>
            </Button>
          {:else}
            <p class="text-muted-foreground text-sm">L-ebda avveniment f'dan il-jum.</p>
          {/each}
        </div>

        <Separator />

        <div class="grid gap-1">
          <h3 class="text-muted-foreground text-sm font-medium">Ippjanati</h3>
          {#each daySlots as s (s.id)}
            <Button variant="ghost" class="h-auto w-full items-start justify-start gap-3 py-2 text-left font-normal" onclick={() => openSlot(s)}>
              <span class="h-8 w-1 shrink-0 rounded-full" style:background={slotColor(s)}></span>
              <span class="grid min-w-0 flex-1 gap-1">
                <span class="truncate text-sm font-medium">{s.title}</span>
                <span class="text-muted-foreground font-mono text-xs">{s.time || 'Matul il-jum'}{s.category ? ` · ${s.category}` : ''}{s.platforms.length ? ` · ${s.platforms.join('/').toUpperCase()}` : ''}</span>
                {#if s.owner || s.due}<span class="text-muted-foreground text-xs">{s.owner}{s.owner && s.due ? ' · ' : ''}{s.due ? `lest sa ${shortDay(s.due)}` : ''}</span>{/if}
                <span class="flex flex-wrap gap-1">
                  <Badge variant={s.status === 'done' ? 'default' : s.status === 'idea' ? 'outline' : 'secondary'}>{STATUS_NAMES[s.status]}</Badge>
                  {#if counts(cal.todos, 'slot', s.id).open}<Badge variant="outline" title="Kompiti miftuħa">☐ {counts(cal.todos, 'slot', s.id).open}</Badge>{/if}
                  {#if isQueued(s)}<Badge variant="secondary" title="Caption, fajl, pjattaforma u jum kollha mimlijin: jiġi skedat meta jkun hawn is-server">Fil-kju</Badge>{/if}
                </span>
              </span>
            </Button>
          {:else}
            <p class="text-muted-foreground text-sm">Xejn ippjanat.</p>
          {/each}
          <Button variant="link" size="sm" class="justify-start px-2" onclick={() => newSlot()}>+ Ippjana post għal dan il-jum</Button>
        </div>

        <Separator />

        <div class="grid gap-1">
          <h3 class="text-muted-foreground text-sm font-medium">Kampanji</h3>
          {#each currentCampaigns as c (c.id)}
            <div class="flex items-center gap-1 rounded-lg {cal.campaign === c.id ? 'bg-accent' : ''}">
              <Button variant="ghost" class="h-auto min-w-0 flex-1 justify-start gap-3 py-2 text-left font-normal" onclick={() => openCampaign(c)}>
                <span class="h-8 w-1 shrink-0 rounded-full" style:background={c.color}></span>
                <span class="grid min-w-0 gap-0.5"><span class="truncate text-sm font-medium">{c.name}</span><span class="text-muted-foreground font-mono text-xs">{shortDay(c.from)} – {shortDay(c.to)}{c.from <= todayStr ? ' · għaddejja' : ''}</span></span>
              </Button>
              <Button variant="outline" size="sm" aria-pressed={cal.campaign === c.id} title="Uri biss din il-kampanja" onclick={() => toggleFilter(c.id)}>{cal.campaign === c.id ? 'Kollox' : 'Biss'}</Button>
            </div>
          {:else}
            <p class="text-muted-foreground text-sm">L-ebda kampanja għaddejja jew li ġejja.</p>
          {/each}
          {#if pastCampaigns.length}
            <Button variant="link" size="sm" class="justify-start px-2" onclick={() => (showPast = !showPast)}>{showPast ? 'Aħbi' : 'Uri'} dawk li għaddew ({pastCampaigns.length})</Button>
            {#if showPast}{#each pastCampaigns as c (c.id)}
              <Button variant="ghost" class="h-auto w-full justify-start gap-3 py-2 text-left font-normal opacity-60" onclick={() => openCampaign(c)}><span class="h-8 w-1 shrink-0 rounded-full" style:background={c.color}></span><span class="grid min-w-0 gap-0.5"><span class="truncate text-sm font-medium">{c.name}</span><span class="text-muted-foreground font-mono text-xs">{shortDay(c.from)} – {shortDay(c.to)} {c.to.slice(0, 4)}</span></span></Button>
            {/each}{/if}
          {/if}
          <Button variant="link" size="sm" class="justify-start px-2" onclick={() => newCampaign()}>+ Kampanja ġdida</Button>
        </div>
      </div>
    {/if}
  </aside>
  {/if}
</div>

{#if postingSlot}<PostNowDialog slot={postingSlot} onclose={() => (postingSlot = null)} />{/if}

<style>
  .todo { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .cal { overflow: hidden; display: flex; gap: 16px; height: 100%; min-height: 0; padding: 16px 20px; }
  .main { flex: 1; min-width: 0; overflow: hidden; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  .head { display: flex; align-items: center; gap: 6px; row-gap: 6px; flex-wrap: wrap; min-width: 0; }
  .head > * { flex-shrink: 0; }
  .filters { flex-basis: 100%; display: flex; align-items: center; gap: 6px; }
  .head .spacer { flex: 1 1 0; min-width: 0; }
  .head .camp { flex-shrink: 1; min-width: 0; max-width: 150px; }
  .title { font-size: 20px; margin: 0 8px 0 0; width: 176px; flex-shrink: 0; font-size: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .foot { margin: 0; text-align: right; }
  .nav { display: flex; gap: 4px; }
  .spacer { flex: 1; }
  .side { width: 296px; flex-shrink: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
  .camp { max-width: 180px; border-left: 4px solid var(--c); }
</style>
