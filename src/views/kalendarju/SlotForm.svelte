<script>
  // A planned post (slot): what it is, which day (and optionally when), where it goes, how far it
  // is (idea, abbozz, lest, ippubblikat: set by hand), and which campaign / event it belongs to.
  import { untrack } from 'svelte';
  import { keys } from '../../lib/platform.js';
  import XIcon from '@lucide/svelte/icons/x';
  import SendIcon from '@lucide/svelte/icons/send';
  import VideoIcon from '@lucide/svelte/icons/video';
  import ImageIcon from '@lucide/svelte/icons/image';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import { Kbd } from '$lib/components/ui/kbd/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import { PLATFORMS } from '../../platforms.js';
  import { STATUSES, STATUS_NAMES, CONTENT_TYPES, FORMATS, formatOf, typeOfFormat } from './campaigns.js';
  import { missingForSchedule, MISSING_NAMES, scheduleRequest, isQueued, SERVER_READY } from './scheduling.js';
  import { dayOf } from './model.js';
  import { autofocus, required } from '../../lib/formkeys.js';
  import TodoList from './TodoList.svelte';

  // owners / categories: names and types already used, offered while typing.
  let { value, campaigns, events, owners = [], categories = [], onsave, onpostnow, onremove, onclose, todos = [], today = '', onaddtodo, ontoggletodo, onremovetodo } = $props();

  // A copy to edit; the parent re-creates this component ({#key}) for another slot.
  let f = $state(untrack(() => ({ ...value, platforms: [...(value.platforms || [])], caption: value.caption || '', media_url: value.media_url || '', media_name: value.media_name || '' })));
  const isNew = untrack(() => !value.id);
  let err = $state('');
  function submit(e) {
    e.preventDefault();
    err = required(f.title, 'It-titlu huwa meħtieġ.');
    if (err) { document.getElementById('sl-title')?.focus(); return; }
    onsave($state.snapshot(f));
  }
  const platforms = PLATFORMS;
  // Events near the slot's day (and the linked one), newest first.
  const nearby = $derived.by(() => {
    const ms = Date.parse(f.day + 'T00:00:00Z');
    return events
      .filter((e) => e.id === f.event || Math.abs(Date.parse(dayOf(e.start) + 'T00:00:00Z') - ms) <= 120 * 86400000)
      .sort((a, b) => (a.start < b.start ? 1 : -1));
  });
  const types = $derived([...new Set([...CONTENT_TYPES, ...categories])]);
  const format = $derived(formatOf(f.category));
  const setFormat = (id) => { f.category = format === id ? '' : typeOfFormat(id); };
  // Ready for the scheduler: a caption, a linked file and a platform. Nothing is sent until the own server exists.
  const missing = $derived(missingForSchedule(f));
  const queued = $derived(isQueued($state.snapshot(f)));
  const request = $derived(scheduleRequest($state.snapshot(f)));
  const whenText = $derived(request ? `${+request.when.slice(8, 10)}/${+request.when.slice(5, 7)}/${request.when.slice(0, 4)} ${request.when.slice(11)}` : '');
</script>

<form onsubmit={submit}>
  <Field.Group class="gap-4">
    <div class="flex items-center justify-between gap-2"><h2 class="text-base font-semibold tracking-tight">{isNew ? 'Post ippjanat ġdid' : 'Post ippjanat'}</h2>
      <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={onclose}><XIcon /></Button></div>
    <Field.Field data-invalid={err ? 'true' : undefined}>
      <Field.Label for="sl-title">X’se jkun</Field.Label>
      <Input id="sl-title" {@attach autofocus} bind:value={f.title} placeholder="eż. Teaser tal-poster" aria-invalid={err ? 'true' : undefined} aria-describedby={err ? 'sl-title-err' : undefined} oninput={() => (err = '')} />
      {#if err}<Field.Error id="sl-title-err">{err}</Field.Error>{/if}
    </Field.Field>
    <div class="grid grid-cols-2 gap-2">
      <Field.Field><Field.Label for="sl-day">Jum</Field.Label><Input id="sl-day" type="date" bind:value={f.day} /></Field.Field>
      <Field.Field><Field.Label for="sl-time">Ħin</Field.Label><Input id="sl-time" type="time" bind:value={f.time} /></Field.Field>
    </div>
    <Field.Field>
      <Field.Title>Format</Field.Title>
      <ToggleGroup.Root type="single" variant="outline" size="sm" class="w-full" aria-label="Format" value={format} onValueChange={(v) => { f.category = v ? typeOfFormat(v) : ''; }}>
        {#each FORMATS as [id, label]}<ToggleGroup.Item value={id} class="flex-1">{#if id === 'video'}<VideoIcon />{:else}<ImageIcon />{/if}{label}</ToggleGroup.Item>{/each}
      </ToggleGroup.Root>
    </Field.Field>
    <div class="grid grid-cols-2 gap-2">
      <Field.Field><Field.Label for="sl-cat">Tip</Field.Label><Input id="sl-cat" list="sl-cats" bind:value={f.category} placeholder="Countdown, Sponsor…" maxlength="80" />
        <datalist id="sl-cats">{#each types as t}<option value={t}></option>{/each}</datalist></Field.Field>
      <Field.Field><Field.Label for="sl-owner">Min jagħmlu</Field.Label><Input id="sl-owner" list="sl-owners" bind:value={f.owner} placeholder="Isem" maxlength="60" />
        <datalist id="sl-owners">{#each owners as o}<option value={o}></option>{/each}</datalist></Field.Field>
    </div>
    <Field.Field><Field.Label for="sl-due">Lest sa</Field.Label><Input id="sl-due" type="date" max={f.day} bind:value={f.due} /></Field.Field>
    <Field.Field>
      <Field.Title>Fejn</Field.Title>
      <ToggleGroup.Root type="multiple" variant="outline" size="sm" spacing={1} class="w-full flex-wrap" aria-label="Fejn" bind:value={f.platforms}>
        {#each platforms as p (p.id)}<ToggleGroup.Item value={p.id} title={p.label} aria-label={p.label}>{@html p.icon}{p.short}</ToggleGroup.Item>{/each}
      </ToggleGroup.Root>
    </Field.Field>
    <Field.Field>
      <Field.Title>Stat</Field.Title>
      <ToggleGroup.Root type="single" variant="outline" size="sm" spacing={1} class="w-full flex-wrap" aria-label="Stat" value={f.status} onValueChange={(v) => { if (v) f.status = v; }}>
        {#each STATUSES as st}<ToggleGroup.Item value={st}>{STATUS_NAMES[st]}</ToggleGroup.Item>{/each}
      </ToggleGroup.Root>
    </Field.Field>
    <Field.Field><Field.Label for="sl-camp">Kampanja</Field.Label>
      <NativeSelect.Root id="sl-camp" class="w-full" bind:value={f.campaign}>
        <NativeSelect.Option value="">L-ebda</NativeSelect.Option>
        {#each campaigns as c (c.id)}<NativeSelect.Option value={c.id}>{c.name}</NativeSelect.Option>{/each}
      </NativeSelect.Root></Field.Field>
    <Field.Field><Field.Label for="sl-ev">Avveniment</Field.Label>
      <NativeSelect.Root id="sl-ev" class="w-full" bind:value={f.event}>
        <NativeSelect.Option value="">L-ebda</NativeSelect.Option>
        {#each nearby as e (e.id)}<NativeSelect.Option value={e.id}>{e.title} · {dayOf(e.start)}</NativeSelect.Option>{/each}
      </NativeSelect.Root></Field.Field>
    <Field.Field><Field.Label for="sl-notes">Noti għall-maker</Field.Label><Textarea id="sl-notes" rows={3} bind:value={f.notes} /></Field.Field>
    <Field.Field><Field.Label for="sl-cap">Caption</Field.Label><Textarea id="sl-cap" rows={4} maxlength="2200" bind:value={f.caption} /></Field.Field>
    <Field.Field><Field.Label for="sl-media">Fajl (Drive)</Field.Label>
      <Input id="sl-media" type="url" bind:value={f.media_url} placeholder="https://drive.google.com/…" maxlength="500" />
      {#if f.media_url}<Input aria-label="Isem il-fajl" bind:value={f.media_name} placeholder="Isem il-fajl" maxlength="120" />{/if}</Field.Field>
    <p class="text-sm {!missing.length ? '' : 'text-muted-foreground'}" title={SERVER_READY ? '' : 'L-iskedar jaħdem mas-server (għadu mhux hawn): għalissa xejn ma jintbagħat.'}>
      {#if missing.length}Nieqes: {missing.map((m) => MISSING_NAMES[m]).join(', ')}{:else}<b class="font-medium">{queued ? 'Fil-kju għall-iskeda' : 'Lest għall-iskeda'}</b> · {whenText}{/if}
    </p>
    {#if !isNew}<TodoList items={todos} {today} onadd={onaddtodo} ontoggle={ontoggletodo} onremove={onremovetodo} />{/if}
    <div class="flex flex-wrap items-center gap-2">
      <Button type="submit">Issejvja <Kbd class="bg-primary-foreground/15 text-primary-foreground">{keys('⌘↵')}</Kbd></Button>
      {#if onpostnow}<Button variant="outline" disabled={!!missing.length || !f.title.trim()} title={missing.length ? `Nieqes: ${missing.map((m) => MISSING_NAMES[m]).join(', ')}` : 'Ippubblika issa (jeħtieġ li tkun dħalt fis-server)'} onclick={() => onpostnow($state.snapshot(f))}><SendIcon data-icon="inline-start" />Poste issa</Button>{/if}
      <Button variant="outline" onclick={onclose}>Ikkanċella</Button>
      {#if !isNew}<Button variant="ghost" class="text-destructive" onclick={onremove}>Ħassar</Button>{/if}
    </div>
  </Field.Group>
</form>
