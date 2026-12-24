<script>
  // Edit one Xogħol card: title, colour, due date, column, checklist and notes.
  // Saves with the revision it was opened with; if someone else changed the
  // card meanwhile, it says so and lets you see theirs or save yours anyway.
  import { tick } from 'svelte';
  import { modKey, keys } from '../../lib/platform.js';
  import Modal from '../../components/Modal.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import XIcon from '@lucide/svelte/icons/x';
  import CalendarIcon from '@lucide/svelte/icons/calendar';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import TrashIcon from '@lucide/svelte/icons/trash-2';
  import { confirm } from '../../lib/app.svelte.js';
  import { board, saveTask, deleteTask, undoable } from './board.svelte.js';
  import { LABELS, TASK_LIMITS, taskFields, sortedColumns, cardsIn, positionAt, itemId, eurosToCents, centsToInput, moneyText } from './model.js';

  let { task, onclose } = $props();

  const copy = t => ({
    title: t.title || '',
    notes: t.notes || '',
    checklist: (t.checklist || []).map(({ budget_cents, spent_cents, ...x }) => ({ ...x, budget: centsToInput(budget_cents), spent: centsToInput(spent_cents) })),
    start_date: t.start_date || '',
    due_date: t.due_date || '',
    label: t.label || '',
    budget: centsToInput(t.budget_cents),
    spent: centsToInput(t.spent_cents),
    column_id: t.column_id,
  });
  // svelte-ignore state_referenced_locally
  let draft = $state(copy(task));
  // svelte-ignore state_referenced_locally
  let base = $state({ ...copy(task), revision: task.revision });
  let error = $state('');
  let saving = $state(false);
  let conflict = $state(null); // the newer card from someone else
  let newItem = $state('');
  let listEl = $state();
  let datesOpen = $state({}); // step id → its date fields are showing

  // Every board's columns, so a card can also move to another board.
  const groups = $derived(sortedColumns(board.boards).map(b => ({
    board: b, columns: sortedColumns(board.columns.filter(c => c.board_id === b.id && !String(c.id).startsWith('tmp-'))),
  })).filter(g => g.columns.length));
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(copy(base)));
  // Step amounts are parts of the card's own amount, so they are shown here but never added to board totals.
  const stepsBudget = $derived(draft.checklist.reduce((n, x) => n + (eurosToCents(x.budget) || 0), 0));
  const stepsSpent = $derived(draft.checklist.reduce((n, x) => n + (eurosToCents(x.spent) || 0), 0));
  const doneCount = $derived(draft.checklist.filter(x => x.done && x.text.trim()).length);
  const itemCount = $derived(draft.checklist.filter(x => x.text.trim()).length);

  function addItem() {
    if (!newItem.trim()) return;
    if (draft.checklist.length >= TASK_LIMITS.items) { error = `Massimu ${TASK_LIMITS.items} punt.`; return; }
    draft.checklist.push({ id: itemId(), text: newItem.trim(), done: false });
    newItem = '';
  }
  async function insertAfter(i) {
    if (draft.checklist.length >= TASK_LIMITS.items) { error = `Massimu ${TASK_LIMITS.items} punt.`; return; }
    const item = { id: itemId(), text: '', done: false };
    draft.checklist.splice(i + 1, 0, item);
    await tick();
    listEl?.querySelector(`[data-item="${item.id}"]`)?.focus();
  }
  function itemKey(e, i) {
    if (e.key === 'Enter' && !modKey(e)) { e.preventDefault(); insertAfter(i); }
    if (e.key === 'Backspace' && !draft.checklist[i].text) {
      e.preventDefault();
      draft.checklist.splice(i, 1);
      tick().then(() => listEl?.querySelectorAll('[data-item]')[Math.max(0, i - 1)]?.focus());
    }
  }

  async function save(revision = base.revision, overwrite = false) {
    error = '';
    const budget = eurosToCents(draft.budget);
    const spent = eurosToCents(draft.spent);
    if (budget === undefined || spent === undefined) { error = 'Ammont mhux validu (eżempju 120 jew 45.50).'; return; }
    const checklist = [];
    for (const { budget: b, spent: s, ...item } of draft.checklist) {
      const [bc, sc] = [eurosToCents(b), eurosToCents(s)];
      if (bc === undefined || sc === undefined) { error = 'Invalid amount in a step (for example 120 or 45.50).'; return; }
      checklist.push({ ...item, budget_cents: bc, spent_cents: sc });
    }
    const body = {
      budget_cents: budget, spent_cents: spent,
      title: draft.title, notes: draft.notes, checklist,
      start_date: draft.start_date || null, due_date: draft.due_date || null, label: draft.label || null,
    };
    if (draft.column_id !== base.column_id) {
      const there = cardsIn(board.tasks, draft.column_id).filter(t => t.id !== task.id);
      body.column_id = draft.column_id;
      body.position = positionAt(there, there.length) ?? (there.length + 1) * 1024;
    }
    const { error: invalid } = taskFields(body, { partial: true });
    if (invalid) { error = invalid; return; }
    saving = true;
    try {
      await saveTask(task.id, body, revision, { base: $state.snapshot(base), overwrite });
      onclose();
    } catch (e) {
      if (e.status === 409 || e.status === 404) {
        conflict = board.tasks.find(t => t.id === task.id) || null;
        if (!conflict) error = 'Dan il-kompitu tħassar minn xi ħadd ieħor.';
      } else error = e.message;
    } finally {
      saving = false;
    }
  }
  function takeTheirs() {
    draft = copy(conflict);
    base = { ...copy(conflict), revision: conflict.revision };
    conflict = null;
  }
  async function close() {
    if (dirty && !(await confirm('Titlef il-bidliet li għamilt f’dan il-kompitu?', { yes: 'Itlaq', no: 'Ibqa’ hawn', danger: true }))) return;
    onclose();
  }
  async function remove() {
    const id = task.id;
    onclose();
    undoable(`“${task.title}” tħassar.`, () => deleteTask(id));
  }
  // Modal focuses its first control (the ×); start on the title instead.
  const focusLater = node => { setTimeout(() => node.focus(), 0); };

  function keydown(e) {
    if (modKey(e) && e.key === 'Enter') { e.preventDefault(); save(); }
  }
</script>

<Modal title="Kompitu" width={580} onclose={close}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div onkeydown={keydown}>
    <Field.Group class="gap-4">
      {#if conflict}
        <Alert.Root role="alert">
          <Alert.Description class="grid gap-2">Xi ħadd ieħor biddel dan il-kompitu waqt li kont qed teditja.
            <div class="flex gap-2">
              <Button variant="outline" size="sm" onclick={takeTheirs}>Ara l-verżjoni tagħhom</Button>
              <Button variant="outline" size="sm" onclick={() => save(conflict.revision, true)}>Issejvja tiegħi xorta</Button>
            </div>
          </Alert.Description>
        </Alert.Root>
      {/if}
      {#if error}<Alert.Root variant="destructive" role="alert"><Alert.Description>{error}</Alert.Description></Alert.Root>{/if}

      <Field.Field>
        <Field.Label for="xg-title">Titlu</Field.Label>
        <Input id="xg-title" bind:value={draft.title} maxlength={TASK_LIMITS.title} {@attach focusLater} />
      </Field.Field>

      <div class="grid items-start gap-4 sm:grid-cols-[auto_1fr]">
        <Field.Field class="w-auto">
          <Field.Label id="xg-label">Kulur</Field.Label>
          <ToggleGroup.Root type="single" spacing={1.5} class="h-8" aria-labelledby="xg-label" value={draft.label || 'none'} onValueChange={(v) => { if (v) draft.label = v === 'none' ? '' : v; }}>
            <ToggleGroup.Item value="none" class="swatch border" title="Xejn" aria-label="Xejn"><XIcon /></ToggleGroup.Item>
            {#each LABELS as l (l.id)}
              <ToggleGroup.Item value={l.id} class="swatch" style="background: {l.color}" title={l.name} aria-label={l.name}></ToggleGroup.Item>
            {/each}
          </ToggleGroup.Root>
        </Field.Field>
        <Field.Field>
          <Field.Label for="xg-col">{groups.length > 1 ? 'Board · Kolonna' : 'Kolonna'}</Field.Label>
          <NativeSelect.Root id="xg-col" class="w-full" bind:value={draft.column_id}>
            {#each groups as g (g.board.id)}
              {#each g.columns as c (c.id)}
                <NativeSelect.Option value={c.id}>{groups.length > 1 ? `${g.board.title} · ${c.title}` : c.title}</NativeSelect.Option>
              {/each}
            {/each}
          </NativeSelect.Root>
        </Field.Field>
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        {#each [['start_date', 'Mill', 'Neħħi d-data tal-bidu'], ['due_date', 'Sa meta', 'Neħħi d-data']] as [key, text, clear]}
          <Field.Field>
            <Field.Label for="xg-{key}">{text}</Field.Label>
            <div class="flex gap-1">
              <Input id="xg-{key}" type="date" bind:value={draft[key]} max={key === 'start_date' ? draft.due_date || undefined : undefined}
                min={key === 'due_date' ? draft.start_date || undefined : undefined} />
              {#if draft[key]}<Button variant="ghost" size="icon" aria-label={clear} title={clear} onclick={() => (draft[key] = '')}><XIcon /></Button>{/if}
            </div>
          </Field.Field>
        {/each}
      </div>

      <div class="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {#each [['budget', 'Budget (€)'], ['spent', 'Intefaq s’issa (€)']] as [key, text]}
          <Field.Field>
            <Field.Label for="xg-{key}">{text}</Field.Label>
            <Input id="xg-{key}" inputmode="decimal" placeholder="0" bind:value={draft[key]} maxlength="12" />
          </Field.Field>
        {/each}
        {#if stepsBudget > 0}
          <p class="text-muted-foreground col-span-full text-xs" class:text-destructive={eurosToCents(draft.budget) != null && stepsBudget > eurosToCents(draft.budget) * 1}>
            Steps: {moneyText(stepsBudget)} budgeted{eurosToCents(draft.budget) ? ` of ${moneyText(eurosToCents(draft.budget))}` : ''}, {moneyText(stepsSpent)} spent
          </p>
        {/if}
        {#if eurosToCents(draft.budget) != null && eurosToCents(draft.spent) != null && eurosToCents(draft.spent) > eurosToCents(draft.budget)}
          <p class="text-destructive col-span-full text-xs font-medium">Spent is more than the budget.</p>
        {/if}
      </div>

      <Field.Field>
        <Field.Label>Checklist {#if itemCount}<span class="text-muted-foreground font-normal">· {doneCount}/{itemCount}</span>{/if}</Field.Label>
        <ul class="grid gap-1" bind:this={listEl}>
          {#each draft.checklist as item, i (item.id)}
            <li class="flex items-center gap-2">
              <Checkbox bind:checked={item.done} aria-label="Lest" />
              <Input class="flex-1 {item.done ? 'text-muted-foreground line-through' : ''}" data-item={item.id} bind:value={item.text}
                maxlength={TASK_LIMITS.itemText} onkeydown={(e) => itemKey(e, i)} aria-label="Punt {i + 1}" />
              <Button variant="ghost" size="icon-sm" class="aria-pressed:text-primary" aria-label="Ibdel id-dati ta’ dan il-punt" title="Dates and budget (shown in the Gantt)"
                aria-pressed={!!(item.start_date || item.due_date || item.budget || item.spent || datesOpen[item.id])}
                onclick={() => (datesOpen[item.id] = !datesOpen[item.id])}><CalendarIcon /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Neħħi l-punt" title="Neħħi" onclick={() => draft.checklist.splice(i, 1)}><XIcon /></Button>
            </li>
            {#if item.start_date || item.due_date || item.budget || item.spent || datesOpen[item.id]}
              <li class="flex flex-wrap items-center gap-2 pl-6">
                <Input class="w-36" type="date" aria-label="Bidu tal-punt" bind:value={item.start_date} max={item.due_date || undefined} />
                <span class="text-muted-foreground">→</span>
                <Input class="w-36" type="date" aria-label="Tmiem tal-punt" bind:value={item.due_date} min={item.start_date || undefined} />
                <Input class="w-24" inputmode="decimal" placeholder="Budget €" aria-label="Step budget" bind:value={item.budget} maxlength="12" />
                <Input class="w-24" inputmode="decimal" placeholder="Spent €" aria-label="Step spent" bind:value={item.spent} maxlength="12" />
              </li>
            {/if}
          {/each}
          <li class="flex items-center gap-2">
            <PlusIcon class="text-muted-foreground size-4" />
            <Input class="flex-1" placeholder="Żid punt (Enter)" aria-label="Punt ġdid" bind:value={newItem} maxlength={TASK_LIMITS.itemText}
              onkeydown={(e) => { if (e.key === 'Enter' && !modKey(e)) { e.preventDefault(); addItem(); } }} />
          </li>
        </ul>
      </Field.Field>

      <Field.Field>
        <Field.Label for="xg-notes">Noti</Field.Label>
        <Textarea id="xg-notes" rows={6} bind:value={draft.notes} maxlength={TASK_LIMITS.notes} placeholder="Dettalji, numri, kuntatti…" />
      </Field.Field>
    </Field.Group>
  </div>

  {#snippet footer()}
    <Button variant="ghost" class="text-destructive mr-auto" onclick={remove}><TrashIcon data-icon="inline-start" />Ħassar</Button>
    <Button variant="outline" onclick={close}>Ikkanċella</Button>
    <Button disabled={saving || !draft.title.trim()} onclick={() => save()}>
      {saving ? 'Qed jissejvja…' : 'Issejvja'} <span class="text-xs opacity-70">{keys('⌘↵')}</span>
    </Button>
  {/snippet}
</Modal>

<style>
  :global([data-slot='dialog-content'] .swatch) { width: 22px; height: 22px; min-width: 22px; padding: 0; border-radius: 999px !important; }
  :global([data-slot='dialog-content'] .swatch[data-state='on']) { box-shadow: 0 0 0 2px var(--background), 0 0 0 4px var(--foreground); }
</style>
