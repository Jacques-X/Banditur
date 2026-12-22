<script>
  // The to-dos tied to one post, event or campaign: tick, remove, and a field to add one.
  // Used in the post form, on the event page and on the campaign page.
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { isLate } from './todos.js';
  let { items, today, onadd, ontoggle, onremove } = $props();
  let text = $state('');
  const short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
  // Not a <form>: this list sits inside the post form, and Enter here must add a task, not save the post.
  function keydown(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    const t = text.trim();
    if (!t) return;
    onadd(t);
    text = '';
  }
</script>

<div class="grid gap-2">
  <h3 class="text-muted-foreground text-sm font-medium">To-do{#if items.length}<span class="ml-1 font-normal">{items.filter((t) => !t.done).length}/{items.length}</span>{/if}</h3>
  {#each items as t (t.id)}
    <div class="flex items-center gap-2 text-sm">
      <Checkbox checked={t.done} aria-label="Lest: {t.title}" onCheckedChange={() => ontoggle(t)} />
      <span class="min-w-0 flex-1 truncate" class:line-through={t.done} class:text-muted-foreground={t.done}>{t.title}</span>
      {#if t.due && !t.done}<span class="font-mono text-xs {isLate(t, today) ? 'text-destructive font-semibold' : 'text-muted-foreground'}">{short(t.due)}</span>{/if}
      <Button variant="ghost" size="icon-xs" aria-label="Neħħi {t.title}" onclick={() => onremove(t)}><XIcon /></Button>
    </div>
  {/each}
  <Input bind:value={text} placeholder="+ Żid kompitu" aria-label="Kompitu ġdid" maxlength="120" onkeydown={keydown} />
</div>
