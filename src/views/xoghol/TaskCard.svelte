<script>
  // One card on the Xogħol board. Ticking a checklist item saves at once;
  // anywhere else opens the edit dialog (or starts a drag, see Xoghol.svelte).
  import * as Card from '$lib/components/ui/card/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import CalendarIcon from '@lucide/svelte/icons/calendar';
  import CoinsIcon from '@lucide/svelte/icons/coins';
  import CheckIcon from '@lucide/svelte/icons/check';
  import NoteIcon from '@lucide/svelte/icons/file-text';
  import { labelById, datesInfo, progress, moneyInfo } from './model.js';

  let { task, today, finished = false, temp = false, ondown, onopen, ontoggle, onkey } = $props();

  const SHOW = 5;
  const label = $derived(labelById(task.label));
  const due = $derived(datesInfo(task.start_date, task.due_date, today, finished));
  const money = $derived(moneyInfo(task));
  const prog = $derived(progress(task.checklist || []));
  const items = $derived((task.checklist || []).slice(0, SHOW));
  const more = $derived(Math.max(0, (task.checklist || []).length - SHOW));
  const hasNotes = $derived(!!task.notes?.trim());
  const aria = $derived(
    [task.title, label?.name, due && `Data: ${due.text}`, money && `Budget: ${money.text}`, prog.total && `${prog.done} minn ${prog.total} lesti`]
      .filter(Boolean).join(', '),
  );
</script>

<Card.Root size="sm" class="relative shrink-0 cursor-grab touch-none gap-0 py-0 outline-none focus-visible:ring-2 focus-visible:ring-ring {temp ? 'cursor-progress opacity-65' : ''}" data-card={task.id} tabindex={0} role="article" aria-label={aria}
  onpointerdown={(e) => ondown?.(e, task, e.currentTarget)}
  onclick={(e) => { if (!e.target.closest('label, input, button')) onopen?.(task); }}
  onkeydown={(e) => onkey?.(e, task)}>
  {#if label}<span class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full" style:background={label.color}></span>{/if}
  <div class="flex flex-col gap-2 px-3 py-2.5">
    <h3 class="text-sm leading-snug font-medium break-words {finished ? 'text-muted-foreground' : ''}">{task.title}</h3>
    {#if items.length}
      <ul class="grid gap-1.5">
        {#each items as item (item.id)}
          <li class="flex items-start gap-2 text-xs">
            <Checkbox id="ci-{task.id}-{item.id}" checked={item.done} disabled={temp} onCheckedChange={(v) => ontoggle?.(task.id, item.id, v === true)} />
            <label for="ci-{task.id}-{item.id}" class="cursor-pointer leading-4 break-words {item.done ? 'text-muted-foreground line-through' : ''}">{item.text}</label>
          </li>
        {/each}
      </ul>
      {#if more}<p class="text-muted-foreground text-xs">+{more} oħra</p>{/if}
    {/if}
    {#if due || money || prog.total || hasNotes}
      <footer class="text-muted-foreground flex flex-wrap items-center gap-2.5 text-xs">
        {#if due}<span class="flex items-center gap-1 {due.tone === 'overdue' ? 'text-destructive font-semibold' : due.tone === 'today' ? 'text-foreground font-semibold' : ''}"><CalendarIcon class="size-3" />{due.text}</span>{/if}
        {#if money}<span class="flex items-center gap-1 {money.tone === 'over' ? 'text-destructive font-semibold' : ''}"><CoinsIcon class="size-3" />{money.text}</span>{/if}
        {#if prog.total}<span class="flex items-center gap-1 {prog.done === prog.total ? 'text-foreground font-medium' : ''}"><CheckIcon class="size-3" />{prog.done}/{prog.total}</span>{/if}
        {#if hasNotes}<span title="Għandu noti"><NoteIcon class="size-3" /></span>{/if}
      </footer>
    {/if}
  </div>
</Card.Root>
