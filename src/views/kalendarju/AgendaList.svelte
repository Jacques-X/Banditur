<script>
  // List view: the days of the range that have something on them, one after the other.
  import { DAYS_LONG, MONTHS } from '../../lib/format.js';
  import VideoIcon from '@lucide/svelte/icons/video';
  import ImageIcon from '@lucide/svelte/icons/image';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { addDays, timeOf, weekday } from './model.js';
  let { from, to, items, today, onopen, onselect } = $props();

  const groups = $derived.by(() => {
    const out = [];
    for (let d = from; d < to; d = addDays(d, 1)) {
      const list = items.filter((i) => i.first <= d && d <= i.last);
      if (list.length) out.push({ d, list });
    }
    return out;
  });
  const when = (it, d) => (it.allDay ? 'Il-jum kollu' : it.first < d ? 'Ikompli' : `${timeOf(it.start)} – ${timeOf(it.end)}`);
</script>

<div class="bg-card min-h-0 flex-1 overflow-y-auto rounded-xl border p-2" data-sc>
  {#each groups as g (g.d)}
    <section class="grid gap-0.5 pb-2">
      <Button variant="ghost" size="sm" class="w-full justify-start gap-2" onclick={() => onselect(g.d)}>
        <b class="font-semibold {g.d === today ? 'text-primary' : ''}">{+g.d.slice(8)} ta' {MONTHS[+g.d.slice(5, 7) - 1]}</b><span class="text-muted-foreground font-normal">{DAYS_LONG[weekday(g.d)]}</span>
      </Button>
      {#each g.list as it (it.key + g.d)}
        <Button variant="ghost" class="h-auto w-full justify-start gap-3 py-1.5 font-normal" onclick={() => onopen(it)}>
          <span class="h-5 w-1 shrink-0 rounded-full" style:background={it.color}></span>
          <span class="text-muted-foreground min-w-[100px] text-left font-mono text-xs">{when(it, g.d)}</span>
          <span class="flex min-w-0 flex-1 items-center gap-1.5">{#if it.kind === 'slot' && it.format}{#if it.format === 'video'}<VideoIcon />{:else}<ImageIcon />{/if}{/if}<span class="truncate">{it.title}</span></span>
          {#if it.kind === 'post'}<Badge variant="outline">post</Badge>{/if}{#if it.kind === 'slot'}<Badge variant="outline">{it.format === 'video' ? 'video' : it.format === 'poster' ? 'poster' : 'post'} · {it.status}</Badge>{/if}
          {#if it.repeat}<Badge variant="outline">↻</Badge>{/if}
        </Button>
      {/each}
    </section>
  {:else}
    <Empty.Root><Empty.Header><Empty.Description>Xejn f'dan il-perijodu.</Empty.Description></Empty.Header></Empty.Root>
  {/each}
</div>
