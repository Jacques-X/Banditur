<script>
  // Create or edit a campaign: a name, a colour, the days it runs, a goal, and how many posts a
  // week it should have (0 = no target). Rules: cleanCampaign in shared/event-rules.js.
  import { untrack } from 'svelte';
  import { keys } from '../../lib/platform.js';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import { Kbd } from '$lib/components/ui/kbd/index.js';
  import { daysBetween } from './model.js';
  import { autofocus, required } from '../../lib/formkeys.js';

  let { value, onsave, onremove, onclose } = $props();
  let f = $state(untrack(() => ({ ...value })));
  const isNew = untrack(() => !value.id);
  let err = $state('');
  function submit(e) {
    e.preventDefault();
    err = required(f.name, 'L-isem tal-kampanja huwa meħtieġ.');
    if (err) { document.getElementById('cp-name')?.focus(); return; }
    onsave($state.snapshot(f));
  }
  const length = $derived(f.from && f.to && f.to >= f.from ? daysBetween(f.from, f.to) + 1 : 0);
</script>

<form onsubmit={submit}>
  <Field.Group class="gap-4">
    <div class="flex items-center justify-between gap-2"><h2 class="text-base font-semibold tracking-tight">{isNew ? 'Kampanja ġdida' : 'Editja l-kampanja'}</h2>
      <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={onclose}><XIcon /></Button></div>
    <Field.Field data-invalid={err ? 'true' : undefined}>
      <Field.Label for="cp-name">Isem</Field.Label>
      <div class="flex gap-2">
        <Input type="color" class="w-10 shrink-0 p-1" bind:value={f.color} aria-label="Kulur" />
        <Input id="cp-name" {@attach autofocus} bind:value={f.name} placeholder="eż. Festa 2027" aria-invalid={err ? 'true' : undefined} aria-describedby={err ? 'cp-name-err' : undefined} oninput={() => (err = '')} />
      </div>
      {#if err}<Field.Error id="cp-name-err">{err}</Field.Error>{/if}
    </Field.Field>
    <div class="grid grid-cols-2 gap-2">
      <Field.Field><Field.Label for="cp-from">Mill</Field.Label><Input id="cp-from" type="date" bind:value={f.from} /></Field.Field>
      <Field.Field><Field.Label for="cp-to">Sa</Field.Label><Input id="cp-to" type="date" bind:value={f.to} /></Field.Field>
    </div>
    {#if length}<p class="text-muted-foreground -mt-3 text-xs">{length} {length === 1 ? 'jum' : 'ijiem'}</p>{/if}
    <Field.Field>
      <Field.Label for="cp-target">Mira: posts fil-ġimgħa</Field.Label>
      <Input id="cp-target" type="number" min="0" max="50" bind:value={f.target} />
      <Field.Description>0 = l-ebda mira. Ġimgħa b’inqas minn hekk tidher bl-oranġjo.</Field.Description>
    </Field.Field>
    <Field.Field><Field.Label for="cp-goal">L-għan</Field.Label><Input id="cp-goal" bind:value={f.goal} placeholder="eż. Biljetti mibjugħa għall-kunċert" /></Field.Field>
    <Field.Field><Field.Label for="cp-notes">Noti</Field.Label><Textarea id="cp-notes" rows={3} bind:value={f.notes} /></Field.Field>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="submit">Issejvja <Kbd class="bg-primary-foreground/15 text-primary-foreground">{keys('⌘↵')}</Kbd></Button>
      <Button variant="outline" onclick={onclose}>Ikkanċella</Button>
      {#if !isNew}<span class="flex-1"></span><Button variant="ghost" class="text-destructive" onclick={onremove}>Ħassar</Button>{/if}
    </div>
  </Field.Group>
</form>
