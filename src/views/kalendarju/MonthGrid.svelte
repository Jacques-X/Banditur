<script>
  // Month view: Monday-first weeks, up to three chips per day, drag a chip to another day.
  // A campaign is only a category: it shows as the colour of its posts, never as a bar across
  // the days. A day ahead with nothing planned, in a campaign week below its target, gets an orange dot.
  import { DAYS } from '../../lib/format.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import { daysBetween, timeOf } from './model.js';
  let { weeks, day, today, month, items, gaps = new Set(), onselect, onopen, onmove } = $props();

  const head = [1, 2, 3, 4, 5, 6, 0].map((i) => DAYS[i]);
  const MAX = 3;
  const on = (d) => items.filter((i) => i.first <= d && d <= i.last);

  let press = null;
  let hover = $state('');
  function down(e, item, cell) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press = { x: e.clientX, y: e.clientY, item, cell, moved: false };
  }
  function move(e) {
    if (!press) return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
    if (!press.item.movable) return;
    press.moved = true;
    hover = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-day]')?.dataset.day || '';
  }
  function up() {
    const p = press, target = hover;
    press = null;
    hover = '';
    if (!p) return;
    if (!p.moved) onopen(p.item);
    else if (target && target !== p.cell) onmove(p.item, daysBetween(p.cell, target), 0);
  }
  function cancel() {
    press = null;
    hover = '';
  }
</script>

<Card.Root data-sc class="min-h-0 flex-1 gap-0 overflow-hidden py-0">
  <div class="bg-muted/50 grid grid-cols-7 border-b">{#each head as h}<span class="text-muted-foreground h-9 px-2 text-xs leading-9 font-medium">{h}</span>{/each}</div>
  <div class="grid min-h-0 flex-1 grid-cols-7 overflow-hidden" style:grid-template-rows="repeat({weeks.length}, minmax(0, 1fr))">
    {#each weeks as week}
      {#each week as d (d)}
        {@const list = on(d)}
        <div data-day={d}
          class={['hover:bg-muted/40 flex min-h-0 min-w-0 cursor-pointer flex-col gap-1 overflow-hidden border-r border-b p-1.5 [&:nth-child(7n)]:border-r-0', d.slice(0, 7) !== month && 'bg-muted/50 text-muted-foreground', d === day && 'ring-ring ring-2 ring-inset', d === hover && 'bg-accent']}
          role="gridcell" tabindex="-1" onclick={() => onselect(d)} onkeydown={(e) => e.key === 'Enter' && onselect(d)}>
          <div class="flex items-center justify-end gap-1">{#if gaps.has(d)}<span class="bg-destructive mr-auto size-1.5 rounded-full" title="Xejn ippjanat, u l-ġimgħa għadha taħt il-mira tal-kampanja" aria-label="Jum vojt"></span>{/if}{#if d === today}<Badge class="h-5 min-w-5 justify-center px-1.5">{+d.slice(8)}</Badge>{:else}<span class="px-1.5 text-sm font-medium">{+d.slice(8)}</span>{/if}</div>
          {#each list.slice(0, MAX) as it (it.key)}
            {@const slot = it.kind === 'slot'}
            <Badge variant={slot ? 'default' : 'secondary'}
              class={['h-auto w-full touch-none justify-start overflow-hidden rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap select-none', it.movable ? 'cursor-grab' : 'cursor-pointer', it.finished && 'opacity-60']}
              style={slot ? `background:${it.color}` : `border-left:3px solid ${it.color}`}
              role="button" tabindex="0"
              onpointerdown={(e) => down(e, it, d)} onpointermove={move} onpointerup={up} onpointercancel={cancel}
              onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onopen(it); } }}>
              {#if !it.allDay && it.first === d}<span class="font-mono opacity-70">{timeOf(it.start)}</span>{/if}<span class="truncate">{it.title}</span>{#if it.tasks?.open}<span class="ml-auto opacity-80" title="Kompiti miftuħa">☐{it.tasks.open}</span>{/if}{#if slot}<span class="{it.tasks?.open ? '' : 'ml-auto'} text-[10px] uppercase opacity-80">{it.status}</span>{/if}
            </Badge>
          {/each}
          {#if list.length > MAX}<Button variant="link" size="xs" class="h-auto justify-start px-1 text-xs" onclick={(e) => { e.stopPropagation(); onselect(d); }}>+{list.length - MAX} oħra</Button>{/if}
        </div>
      {/each}
    {/each}
  </div>
</Card.Root>
