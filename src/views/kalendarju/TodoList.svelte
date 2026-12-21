<script>
  // The to-dos tied to one post, event or campaign: tick, remove, and a field to add one.
  // Used in the post form, on the event page and on the campaign page.
  import Icon from '../../components/Icon.svelte';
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

<div class="tl">
  <div class="th">To-do{#if items.length}&nbsp;<span class="muted">{items.filter((t) => !t.done).length}/{items.length}</span>{/if}</div>
  {#each items as t (t.id)}
    <div class="row" class:done={t.done}>
      <input type="checkbox" checked={t.done} aria-label="Lest: {t.title}" onchange={() => ontoggle(t)} />
      <span class="tt">{t.title}</span>
      {#if t.due && !t.done}<span class="due" class:late={isLate(t, today)}>{short(t.due)}</span>{/if}
      <button class="x" type="button" aria-label="Neħħi {t.title}" onclick={() => onremove(t)}><Icon name="x" size={12} /></button>
    </div>
  {/each}
  <input class="input sm add" bind:value={text} placeholder="+ Żid kompitu" aria-label="Kompitu ġdid" maxlength="120" onkeydown={keydown} />
</div>

<style>
  .tl { display: flex; flex-direction: column; gap: 4px; }
  .th { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--lg-muted); }
  .row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .row.done .tt { text-decoration: line-through; color: var(--lg-muted); }
  .tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .due { font-family: var(--font-mono); font-size: 11px; color: var(--lg-muted); }
  .due.late { color: var(--danger-fg, #b42318); font-weight: 600; }
  .x { all: unset; cursor: pointer; color: var(--lg-muted); padding: 2px; }
  .x:hover { color: var(--danger-fg, #b42318); }
  .add { width: 100%; box-sizing: border-box; }
</style>
