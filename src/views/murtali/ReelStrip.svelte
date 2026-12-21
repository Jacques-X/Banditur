<script>
  // The Reel panel (right side of Murtali): the ticked fireworks in the order they will play (drag to reorder, or use the arrows),
  // a counter that guides toward 6-7, "Agħżel l-aqwa 7", "L-istess għal kollha" and the platform checks.
  import { clock, duration, aimed } from './reel.js';
  import { fileSrc } from '../../lib/tauri.js';
  import { FW } from '../../strings.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import XIcon from '@lucide/svelte/icons/x';

  let {
    reel = [], numbers = {}, thumbs = {}, selectedId = null, total = 0, canCopyCrop = false,
    onselect = () => {}, onreorder = () => {}, onremove = () => {}, onbest = () => {}, oncopy = () => {},
  } = $props();
  let dragFrom = $state(-1);
  let over = $state(-1);
</script>

<section aria-label={FW.reelStrip}>
<Card.Root size="sm" class="shrink-0"><Card.Content class="flex flex-col gap-2">
  <div class="flex flex-wrap items-center gap-2">
    <strong class="font-medium">{FW.reelStrip}</strong>
    <Badge variant="secondary" role="status">{FW.reelCount(reel.length)}</Badge>
    <span class="text-muted-foreground text-xs">{clock(total)}</span>
  </div>
  <div class="flex flex-wrap gap-1.5">
    <Button variant="outline" size="sm" onclick={onbest}>{FW.best7}</Button>
    <Button variant="outline" size="sm" disabled={!canCopyCrop} onclick={oncopy}>{FW.sameForAll}</Button>
  </div>
  {#if reel.length}
    <ol class="strip" aria-label={FW.reelHint}>
      {#each reel as it, i (it.id)}
        <li class="chip" class:sel={it.id === selectedId} class:over={over === i && dragFrom !== i} draggable="true"
            ondragstart={(e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
            ondragover={(e) => { e.preventDefault(); over = i; }}
            ondragleave={() => { if (over === i) over = -1; }}
            ondrop={(e) => { e.preventDefault(); if (dragFrom >= 0) onreorder(dragFrom, i); dragFrom = -1; over = -1; }}
            ondragend={() => { dragFrom = -1; over = -1; }}>
          <button type="button" class="pic" onclick={() => onselect(it.id)} title="{FW.itemN(numbers[it.id] ?? '')} · {clock(duration(it))}">
            {#if thumbs[it.id]?.file}<img src={fileSrc(thumbs[it.id].file)} alt="" draggable="false" />{/if}
            <span class="n">{i + 1}</span>
            {#if !aimed(it)}<span class="na">{FW.notAimed}</span>{/if}
          </button>
          <div class="flex justify-between">
            <Button variant="ghost" size="icon-xs" aria-label="←" disabled={i === 0} onclick={() => onreorder(i, i - 1)}><ChevronLeftIcon /></Button>
            <Button variant="ghost" size="icon-xs" aria-label={FW.remove} onclick={() => onremove(it.id)}><XIcon /></Button>
            <Button variant="ghost" size="icon-xs" aria-label="→" disabled={i === reel.length - 1} onclick={() => onreorder(i, i + 1)}><ChevronRightIcon /></Button>
          </div>
        </li>
      {/each}
    </ol>
    <p class="text-muted-foreground text-xs">{FW.reelHint}</p>
  {:else}
    <p class="text-muted-foreground text-xs">{FW.reelEmpty}</p>
  {/if}
</Card.Content></Card.Root>
</section>

<style>
  .strip { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { flex: 0 0 auto; width: 88px; display: flex; flex-direction: column; gap: 2px; border-radius: var(--radius-md); }
  .chip.sel .pic { outline: 2px solid var(--primary); }
  .chip.over { box-shadow: -3px 0 0 var(--primary); }
  .pic { position: relative; width: 88px; height: 50px; border: 0; padding: 0; border-radius: var(--radius-md); background: var(--stage); overflow: hidden; cursor: grab; }
  .pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .n { position: absolute; left: 4px; top: 3px; font-size: 11px; font-weight: 700; color: var(--primary-foreground); background: var(--primary); border-radius: 4px; padding: 0 5px; }
  .na { position: absolute; left: 0; right: 0; bottom: 0; font-size: 10px; text-align: center; color: #fff; background: #000a; }
</style>
