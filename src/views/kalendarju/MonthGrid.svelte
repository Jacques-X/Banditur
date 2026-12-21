<script>
  // Month view: Monday-first weeks, up to three chips per day, drag a chip to another day.
  // A campaign is only a category: it shows as the colour of its posts, never as a bar across
  // the days. A day ahead with nothing planned, in a campaign week below its target, gets an orange dot.
  import { DAYS } from '../../lib/format.js';
  import Icon from '../../components/Icon.svelte';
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

<div data-sc class="bg-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border shadow-xs">
  <div class="bg-muted grid grid-cols-7 border-b">{#each head as h}<span class="text-muted-foreground px-2 py-1.5 text-[11px] font-semibold tracking-wide uppercase">{h}</span>{/each}</div>
  <div class="grid min-h-0 flex-1 grid-cols-7 overflow-hidden" style:grid-template-rows="repeat({weeks.length}, minmax(0, 1fr))">
    {#each weeks as week}
      {#each week as d (d)}
        {@const list = on(d)}
        <div data-day={d}
          class={['flex min-h-0 min-w-0 cursor-pointer flex-col gap-0.5 overflow-hidden border-r border-b p-1 [&:nth-child(7n)]:border-r-0', d.slice(0, 7) !== month && 'bg-muted', d === day && 'ring-primary ring-2 ring-inset', d === hover && 'bg-accent']}
          role="gridcell" tabindex="-1" onclick={() => onselect(d)} onkeydown={(e) => e.key === 'Enter' && onselect(d)}>
          <div class="flex items-center justify-end gap-1">{#if gaps.has(d)}<span class="mr-auto ml-0.5 size-[7px] rounded-full bg-amber-500" title="Xejn ippjanat, u l-ġimgħa għadha taħt il-mira tal-kampanja" aria-label="Jum vojt"></span>{/if}<span class={['rounded-full px-1.5 py-px text-xs font-semibold', d.slice(0, 7) !== month && 'text-muted-foreground', d === today && 'bg-primary text-primary-foreground']}>{+d.slice(8)}</span></div>
          {#each list.slice(0, MAX) as it (it.key)}
            {@const slot = it.kind === 'slot'}
            <div
              class={['flex touch-none items-baseline gap-1 overflow-hidden text-[11.5px] leading-snug whitespace-nowrap select-none', it.movable ? 'cursor-grab' : 'cursor-pointer',
                slot ? ['px-1.5 py-px font-semibold text-white', it.format === 'video' ? 'rounded-full px-2' : 'rounded-[3px]'] : it.kind === 'post' ? 'bg-muted rounded-[5px] border-l-[3px] border-dashed px-1.5 py-px' : 'rounded-[5px] border-l-[3px] px-1.5 py-px font-normal',
                it.finished && 'opacity-60']}
              style:--c={it.color} style:background={slot ? it.color : it.kind === 'post' ? undefined : 'color-mix(in srgb, var(--c) 14%, transparent)'} style:border-left-color={slot ? undefined : it.color}
              role="button" tabindex="0"
              onpointerdown={(e) => down(e, it, d)} onpointermove={move} onpointerup={up} onpointercancel={cancel}
              onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onopen(it); } }}>
              {#if slot && it.format}<span class="inline-flex shrink-0 self-center" title={it.format === 'video' ? 'Video' : 'Poster'}><Icon name={it.format === 'video' ? 'video' : 'image'} size={11} /></span>{/if}{#if !it.allDay && it.first === d}<span class="font-mono text-[10.5px] {slot ? 'opacity-85' : 'text-muted-foreground'}">{timeOf(it.start)}</span>{/if}<span class="truncate">{it.title}</span>{#if it.tasks?.open}<span class="ml-auto text-[10px] font-bold opacity-90" title="Kompiti miftuħa">☐{it.tasks.open}</span>{/if}{#if slot}<span class="{it.tasks?.open ? 'ml-1' : 'ml-auto'} text-[9.5px] font-bold uppercase opacity-80">{it.status}</span>{/if}
            </div>
          {/each}
          {#if list.length > MAX}<button class="text-muted-foreground hover:text-foreground cursor-pointer px-1.5 text-left text-[11px] hover:underline" type="button" onclick={(e) => { e.stopPropagation(); onselect(d); }}>+{list.length - MAX} oħra</button>{/if}
        </div>
      {/each}
    {/each}
  </div>
</div>
