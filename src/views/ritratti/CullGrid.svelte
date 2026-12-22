<script>
  // Ritratti culling: the thumbnail grid and the loupe (same pane, no modal). The scan and the choices live in
  // scan.svelte.js, the decisions in cull.js; this file is only the screen. The look preview (Dawl, Sħana, Kuntrast) is the
  // same curves the export applies: one SVG feComponentTransfer per look with a 65-point table for each of R, G and B, in sRGB.
  // The album cover editor opens in this same pane (button only: C keeps a photo).
  import { tick, onMount } from 'svelte';
  import { modKey, keys } from '../../lib/platform.js';
  import { invoke, fileSrc } from '../../lib/tauri.js';
  import { toast, openSettings } from '../../lib/app.svelte.js';
  import { scan, ensureScan, stopScan, checkpoint, edit, undo, saveCover } from './scan.svelte.js';
  import {
    chipCounts, visible, suggestedNames, isKept, previewGamma, previewLook, gammaOf, sliderOf, gammaLabel, stepGamma, lookTables, lookKey, isNeutralLook,
    ownValues, hasOwnLook, signed, moveIndex, rangeBetween, SLIDER_MIN, SLIDER_MAX, SLIDER_STEP,
  } from './cull.js';
  import { gridLayout, windowRange, scrollToCell, distinctLooks, PAD } from './window.js';
  import { photoCount } from './plan.js';
  import { album, refreshOverlay } from './album.svelte.js';
  import CoverEditor from './CoverEditor.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';

  /** states: one per scanned photo (cull.js buildStates); bright: auto-brightness switch of the form; output: the run's output folder. */
  let { states, bright, output = '' } = $props();

  const CHIPS = [['all', 'Kollha'], ['kept', 'Miżmuma'], ['rejected', 'Imwarrba'], ['duplicate', 'Duplikati'], ['blurry', 'Mċajpra']];
  let filter = $state('all');
  let hideOff = $state(false); // the all-photos view leaves out the photos that are not kept
  let cursor = $state(-1);
  let anchor = $state(-1);
  let selected = $state.raw(new Set());
  let loupe = $state(false);
  let cover = $state(false);
  let compare = $state(false);
  let bigSrc = $state('');
  let root = $state();
  let gridEl = $state();

  const items = $derived(scan.items);
  const counts = $derived(chipCounts(states));
  const vis = $derived(visible(states, filter, hideOff));
  const cur = $derived(cursor >= 0 && cursor < items.length ? cursor : -1);
  const pos = $derived(vis.indexOf(cur));
  const gOf = (i) => previewGamma(items[i], states[i]?.gamma ?? null, bright);
  const lookOf = (i) => previewLook(items[i], states[i], bright);
  // Windowing (window.js): only the rows near the viewport are in the DOM; the columns are set from the width.
  let viewW = $state(0), viewH = $state(0), scrollTop = $state(0);
  const lay = $derived(gridLayout(viewW));
  const win = $derived(windowRange(vis.length, lay, scrollTop, viewH));
  // one SVG filter per distinct look among the rendered cells and the open photo (keyed by the rounded triple k / warmth / contrast)
  const defs = $derived.by(() => {
    const m = distinctLooks(vis, win.first, win.last, lookOf, lookKey, isNeutralLook, [cur]);
    return [...m].map(([k, l]) => ({ k, t: lookTables(l).map((c) => c.map((y) => y.toFixed(5)).join(' ')) }));
  });
  const filterOf = (i) => { if (compare) return null; const l = lookOf(i); return isNeutralLook(l) ? null : `url(#rg${lookKey(l)})`; };

  $effect(() => { if (cursor < 0 && vis.length) { cursor = vis[0]; anchor = cursor; selected = new Set([cursor]); } });
  $effect(() => { if (loupe && cur < 0) loupe = false; });
  $effect(() => { if (cover && cur < 0) cover = false; });
  onMount(() => { refreshOverlay(); });
  $effect(() => { if (cursor >= items.length && cursor >= 0) { cursor = -1; anchor = -1; selected = new Set(); } });

  // The loupe's large picture: the thumbnail at once, the 2048 px preview when it is ready.
  let token = 0;
  $effect(() => {
    if (!loupe || cur < 0) return;
    const it = items[cur], my = ++token;
    bigSrc = fileSrc(it.thumb);
    invoke('photo_preview', { path: it.path }).then((f) => { if (my === token && f) bigSrc = fileSrc(f); }).catch(() => {});
  });

  const targets = () => (selected.has(cur) && selected.size ? [...selected] : cur >= 0 ? [cur] : []);
  function setManual(m) {
    const t = targets();
    if (!t.length) return;
    checkpoint();
    edit(t.map((i) => items[i].name), { manual: m });
  }
  function setGamma(g) {
    const t = targets();
    if (!t.length) return;
    edit(t.map((i) => items[i].name), { gamma: g });
  }
  function bump(dir) {
    const t = targets();
    if (!t.length) return;
    checkpoint();
    for (const i of t) edit([items[i].name], { gamma: stepGamma(gOf(i), dir) });
  }
  /** Warmth or contrast of the selection (field: 'warm' | 'contrast'; 0 = none). */
  function setLook(field, v) {
    const t = targets();
    if (!t.length) return;
    edit(t.map((i) => items[i].name), { [field]: v });
  }
  const sliderValue = (i) => sliderOf(gOf(i));
  const lookValue = (i, field) => states[i]?.[field] ?? 0;
  /** The crop insets of a photo, [left, top, right, bottom] as fractions (zeros when none). */
  const cropOf = (i) => states[i]?.crop ?? [0, 0, 0, 0];
  /** One side of the selection's crop, in percent of that side (0 = none). */
  function setCrop(side, pct) {
    const t = targets();
    if (!t.length) return;
    const v = [0, 0, 0, 0];
    v[side] = pct / 100;
    const base = cropOf(t[0]);
    const next = base.slice();
    next[side] = v[side];
    edit(t.map((i) => items[i].name), { crop: next.every((x) => x === 0) ? null : next });
  }

  function openCover() {
    if (cur < 0) return;
    if (!album.path) {
      toast('Agħżel overlay għall-album cover fis-Settings → Watermarks.', 'warn', { label: 'Settings', onClick: () => openSettings('marki') });
      return;
    }
    cover = true;
  }
  function closeCover() { cover = false; root?.focus(); }
  const auto = (i) => states[i]?.gamma == null && bright;

  const columns = () => lay.cols;
  /** Bring the photo at position `p` of the list into view even when its row is not rendered. */
  function reveal(p) {
    if (!gridEl || p < 0) return;
    const t = scrollToCell(p, lay, gridEl.scrollTop, gridEl.clientHeight);
    if (t != null) { gridEl.scrollTop = Math.max(0, t); scrollTop = gridEl.scrollTop; }
  }
  async function goTo(i, extend) {
    if (i == null || i < 0) return;
    cursor = i;
    if (extend && anchor >= 0 && vis.includes(anchor)) selected = new Set(rangeBetween(vis.indexOf(anchor), vis.indexOf(i)).map((p) => vis[p]));
    else { anchor = i; selected = new Set([i]); }
    reveal(vis.indexOf(i));
    await tick();
  }
  function pick(i, e) {
    root?.focus();
    if (e.shiftKey && anchor >= 0) goTo(i, true);
    else if (modKey(e)) {
      const s = new Set(selected);
      if (s.has(i) && s.size > 1) s.delete(i); else s.add(i);
      selected = s; cursor = i; anchor = i;
    } else goTo(i, false);
  }
  function open(i) { cursor = i; selected = new Set([i]); anchor = i; loupe = true; root?.focus(); }

  function onkey(e) {
    if (cover) { if (e.key === 'Escape') { e.preventDefault(); closeCover(); } return; } // the cover editor has its own keys
    const t = e.target;
    if (t.matches?.('textarea, select, input:not([type=range])')) return;
    const mod = modKey(e);
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { if (undo()) e.preventDefault(); return; }
    if (mod || e.altKey || !items.length) return;
    const k = e.key;
    if (k.startsWith('Arrow')) {
      if (t.getAttribute?.('role') === 'slider') return; // the slider keeps its own arrows
      e.preventDefault();
      if (!vis.length) return;
      const p = pos < 0 ? 0 : pos;
      if (loupe) { if (k === 'ArrowLeft' || k === 'ArrowRight') goTo(vis[moveIndex(p, k, 1, vis.length)], false); return; }
      goTo(vis[moveIndex(p, k, columns(), vis.length)], e.shiftKey);
      return;
    }
    if ((k === 'Enter' || k === ' ') && t.tagName === 'BUTTON' && !t.dataset.cell) return;
    if (k === 'Enter' || k === ' ') { e.preventDefault(); if (loupe) loupe = false; else if (cur >= 0) loupe = true; return; }
    if (k === 'Escape') { if (loupe) { e.preventDefault(); loupe = false; } return; }
    const lower = k.toLowerCase();
    if (lower === 'p' || lower === 'c') setManual('keep');
    else if (lower === 'x') setManual('reject');
    else if (lower === 'u') setManual(null);
    else if (k === '[') bump(-1);
    else if (k === ']') bump(+1);
    else if (k === '0') { checkpoint(); setGamma(null); }
    else return;
    e.preventDefault();
  }

  const badge = (st) => (st.auto === 'error' ? 'Żball' : st.manual === 'reject' ? 'Imwarrab' : !isKept(st) ? (st.auto === 'duplicate' ? 'Duplikat' : 'Mċajpar') : '');
  const suggested = $derived(suggestedNames(items, states));
  /** One click: reject every suggested duplicate and blurry photo (⌘Z brings them back) and stop showing them in Kollha. */
  function rejectSuggested() {
    if (!suggested.length) return;
    checkpoint();
    edit(suggested, { manual: 'reject' });
    hideOff = true;
  }
  const pct = $derived(scan.total ? Math.round((scan.count / scan.total) * 100) : 0);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="cull" bind:this={root} tabindex="-1" role="application" aria-label="Għażla tar-ritratti" onkeydown={onkey}>
  <svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">
    <defs>
      {#each defs as d (d.k)}
        <filter id="rg{d.k}" color-interpolation-filters="sRGB">
          <feComponentTransfer>
            <feFuncR type="table" tableValues={d.t[0]} />
            <feFuncG type="table" tableValues={d.t[1]} />
            <feFuncB type="table" tableValues={d.t[2]} />
          </feComponentTransfer>
        </filter>
      {/each}
    </defs>
  </svg>

  {#if scan.running}
    <div class="scanbar">
      <span class="text-sm">Qed jaqra r-ritratti… {scan.count}{scan.total ? ` / ${scan.total}` : ''}</span>
      <Progress class="flex-1" value={pct} aria-hidden="true" />
      <Button variant="outline" size="sm" onclick={stopScan}>Ikkanċella</Button>
    </div>
  {:else if scan.error}
    <Alert.Root variant="destructive"><Alert.Description>{scan.error} <Button variant="link" class="h-auto px-0" onclick={() => ensureScan(scan.dir, scan.source)}>Erġa’ pprova</Button></Alert.Description></Alert.Root>
  {:else if scan.cancelled}
    <Alert.Root><Alert.Description>L-iskan twaqqaf. Mingħajru, it-tħaddim jiddeċiedi waħdu dwar duplikati u mċajpra. <Button variant="link" class="h-auto px-0" onclick={() => ensureScan(scan.dir, scan.source)}>Skennja mill-ġdid</Button></Alert.Description></Alert.Root>
  {/if}

  {#if !items.length}
    {#if !scan.running && !scan.error && !scan.cancelled}<Empty.Root><Empty.Header><Empty.Description>L-ebda ritratt f’dan il-folder.</Empty.Description></Empty.Header></Empty.Root>{/if}
  {:else if cover && cur >= 0}
    {#key items[cur].path}
      <CoverEditor item={items[cur]} look={lookOf(cur)} saved={scan.edits.cover} folder={scan.dir} {output} onsave={saveCover} onclose={closeCover} />
    {/key}
  {:else if loupe && cur >= 0}
    {@const st = states[cur]}
    {@const it = items[cur]}
    <div class="loupe">
      <div class="lbar">
        <Button variant="outline" size="sm" onclick={() => { loupe = false; root?.focus(); }}>← Lura (Esc)</Button>
        <strong class="truncate" title={it.path}>{it.name}</strong>
        <span class="text-muted-foreground font-mono text-xs">{pos + 1} / {vis.length}</span>
        <span class="flex-1"></span>
        <span class="text-muted-foreground text-xs">nitidezza {Math.round(it.sharp)}{st.auto === 'duplicate' && st.of ? ` · duplikat ta’ ${st.of}` : ''}</span>
        {#if badge(st)}<Badge variant={st.manual === 'reject' ? 'destructive' : 'secondary'}>{badge(st)}</Badge>{/if}
      </div>
      <div class="lbody">
        <div class="stage">
          {#if bigSrc}<img src={bigSrc} alt={it.name} style:filter={filterOf(cur)} />{/if}
        </div>
        <aside class="side">
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium">Dawl</span><span class="flex-1"></span><span class="font-mono text-xs">{auto(cur) ? 'Awto' : gammaLabel(gOf(cur))}</span></div>
            <Slider type="single" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={sliderValue(cur)} aria-label="Dawl" onValueChange={(v) => setGamma(gammaOf(v))}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
            <div class="flex items-center gap-2">
              <Button variant="link" size="sm" class="h-auto px-0" onclick={() => { checkpoint(); setGamma(null); }}>Awto (0)</Button>
            </div>
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium">Sħana</span><span class="flex-1"></span><span class="font-mono text-xs">{signed(lookValue(cur, 'warm'))}</span>
              {#if lookValue(cur, 'warm')}<Button variant="link" size="sm" class="h-auto px-0" aria-label="Sħana: erġa’ għal 0" onclick={() => { checkpoint(); setLook('warm', 0); }}>Erġa' 0</Button>{/if}</div>
            <Slider type="single" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'warm')} aria-label="Sħana (kiesaħ — sħun)" onValueChange={(v) => setLook('warm', v)}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium">Kuntrast</span><span class="flex-1"></span><span class="font-mono text-xs">{signed(lookValue(cur, 'contrast'))}</span>
              {#if lookValue(cur, 'contrast')}<Button variant="link" size="sm" class="h-auto px-0" aria-label="Kuntrast: erġa’ għal 0" onclick={() => { checkpoint(); setLook('contrast', 0); }}>Erġa' 0</Button>{/if}</div>
            <Slider type="single" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'contrast')} aria-label="Kuntrast" onValueChange={(v) => setLook('contrast', v)}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium" title="Ombri: ħeles id-dellijiet, mingħajr ma tbiddel il-bjad">Ombri</span><span class="flex-1"></span><span class="font-mono text-xs">{signed(lookValue(cur, 'shadows'))}</span>
              {#if lookValue(cur, 'shadows')}<Button variant="link" size="sm" class="h-auto px-0" aria-label="Ombri: erġa’ għal 0" onclick={() => { checkpoint(); setLook('shadows', 0); }}>Erġa' 0</Button>{/if}</div>
            <Slider type="single" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'shadows')} aria-label="Ombri" onValueChange={(v) => setLook('shadows', v)}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium" title="Iddawwar ir-ritratt b’ din l-angolu (+ = lejn ix-xellug). Il-kantunieri sewda jitqattgħu awtomatikament">Angolu</span><span class="flex-1"></span><span class="font-mono text-xs">{lookValue(cur, 'angle') ? `${lookValue(cur, 'angle') > 0 ? '+' : ''}${lookValue(cur, 'angle').toFixed(2)}°` : '0°'}</span>
              {#if lookValue(cur, 'angle')}<Button variant="link" size="sm" class="h-auto px-0" aria-label="Angolu: erġa’ għal 0" onclick={() => { checkpoint(); setLook('angle', 0); }}>Erġa' 0</Button>{/if}</div>
            <Slider type="single" min={-10} max={10} step={0.25} value={lookValue(cur, 'angle')} aria-label="Angolu" onValueChange={(v) => setLook('angle', v)}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2"><span class="text-sm font-medium" title="Qtugħ mill-ġnub, b’perċentwal tal-ġnub tar-ritratt">Qtugħ</span><span class="flex-1"></span>
              {#if states[cur]?.crop}<Button variant="link" size="sm" class="h-auto px-0" aria-label="Qtugħ: erġa’ kollu" onclick={() => { checkpoint(); setLook('crop', null); }}>Erġa' kollu</Button>{/if}</div>
            {#each [['Minn xellug', 0], ['Minn fuq', 1], ['Minn lemin', 2], ['Minn isfel', 3]] as [label, side]}
              <div class="flex items-center gap-2 text-xs"><span class="text-muted-foreground">{label}</span><span class="flex-1"></span><span class="font-mono text-xs">{Math.round(cropOf(cur)[side] * 100)}%</span></div>
              <Slider type="single" min={0} max={40} step={1} value={Math.round(cropOf(cur)[side] * 100)} aria-label={`Qtugħ ${label.toLowerCase()}`} onValueChange={(v) => setCrop(side, v)}
              onpointerdowncapture={checkpoint} onkeydowncapture={checkpoint} onpointerup={() => root?.focus()} />
            {/each}
          </div>
          <div class="grid gap-2">
            <div class="flex items-center gap-2">
              <span class="flex-1"></span>
              <Button variant="outline" size="sm" onpointerdown={() => (compare = true)} onpointerup={() => (compare = false)} onpointerleave={() => (compare = false)} onpointercancel={() => (compare = false)}>⟷ Żomm biex tqabbel</Button>
            </div>
            <p class="text-muted-foreground text-xs">L-oriġinal ma jinbidilx; id-dawl, is-sħana u l-kuntrast jitfgħu biss fl-output.</p>
          </div>
          <div class="flex gap-2">
            <Button variant={isKept(st) ? 'secondary' : 'outline'} class="flex-1" aria-pressed={isKept(st)} onclick={() => setManual('keep')}>Żomm (C)</Button>
            <Button variant={st.manual === 'reject' ? 'destructive' : 'outline'} class="flex-1" aria-pressed={st.manual === 'reject'} onclick={() => setManual('reject')}>Warrab (X)</Button>
          </div>
          <Button variant="link" size="sm" class="h-auto px-0" onclick={() => setManual(null)}>Erġa’ awtomatiku (U)</Button>
          <div class="grid gap-2">
            <Button variant="outline" disabled={!album.path} onclick={openCover} title={album.path ? 'Ħu din ir-ritratt għall-album cover' : 'Agħżel overlay fis-Settings → Watermarks'}>Album cover</Button>
            {#if !album.path}<p class="text-muted-foreground text-xs">Għad m’hemmx overlay. <Button variant="link" size="sm" class="h-auto px-0" onclick={() => openSettings('marki')}>Settings → Watermarks</Button></p>{/if}
          </div>
        </aside>
      </div>
    </div>
  {:else}
    <div class="flex flex-wrap items-center gap-2">
      <ToggleGroup.Root type="single" variant="outline" size="sm" aria-label="Filtru" value={filter} onValueChange={(v) => { if (v) filter = v; }}>
        {#each CHIPS as [f, label]}<ToggleGroup.Item value={f}>{label} {counts[f]}</ToggleGroup.Item>{/each}
      </ToggleGroup.Root>
      <span class="flex-1"></span>
      <Button variant="outline" size="sm" disabled={!suggested.length} onclick={rejectSuggested} title="Warrab id-duplikati u l-mċajpra kollha li ssuġġerixxa l-iskan; {keys('⌘Z')} iġibhom lura">Warrab is-suġġeriti ({suggested.length})</Button>
      <Label class="text-sm font-normal"><Checkbox bind:checked={hideOff} />Aħbi l-imwarrba</Label>
    </div>
    <div class="grid" bind:this={gridEl} role="listbox" aria-multiselectable="true" aria-label="Album" aria-rowcount={Math.ceil(vis.length / lay.cols)}
      bind:clientWidth={viewW} bind:clientHeight={viewH} onscroll={(e) => { scrollTop = e.currentTarget.scrollTop; }}>
     <div class="cells" style:--cols={lay.cols} style:--rowh="{lay.rowH}px" style:padding-top="{PAD + win.padTop}px" style:padding-bottom="{PAD + win.padBottom}px">
      {#each vis.slice(win.first, win.last) as i (items[i].path)}
        {@const st = states[i]}
        {@const b = badge(st)}
        <button type="button" class="cell" class:off={!isKept(st)} class:sel={selected.has(i)} class:cur={i === cur} data-i={i} data-cell="1" tabindex="-1"
          role="option" aria-selected={selected.has(i)} title={items[i].name}
          onclick={(e) => pick(i, e)} ondblclick={() => open(i)}>
          <span class="box">
            {#if items[i].error}<span class="text-destructive text-xs">Ma nqarax</span>
            {:else}<img src={fileSrc(items[i].thumb)} alt="" loading="lazy" decoding="async" style:filter={filterOf(i)} />{/if}
            {#if b}<Badge variant={st.manual === 'reject' || st.auto === 'error' ? 'destructive' : 'secondary'} class="absolute top-1 left-1 h-4 px-1.5 text-[10px]">{b}</Badge>{/if}
            {#if hasOwnLook(st) && isKept(st)}<Badge variant="outline" class="bg-background absolute top-1 right-1 h-4 px-1 text-xs" title={ownValues(st)}>☀</Badge>{/if}
            {#if scan.edits.cover?.name === items[i].name}<Badge class="absolute bottom-1 left-1 h-4 px-1.5 text-[10px]" title="Album cover">Cover</Badge>{/if}
          </span>
          <span class="nm truncate">{items[i].name}</span>
        </button>
      {/each}
     </div>
    </div>
    <p class="keys text-muted-foreground text-xs">C żomm · X warrab · U awtomatiku · [ ] dawl · Space/Enter loupe · ⇧ għażla · {keys('⌘Z')} undo · {photoCount(counts.kept)} miżmuma</p>
  {/if}
</div>


<style>
  .cull { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; outline: none; }
  .defs { position: absolute; width: 0; height: 0; overflow: hidden; }
  .grid { flex: 1; min-height: 0; overflow: auto; }
  /* the spacers are padding of this inner grid (padding on the flex item itself would stop it shrinking to the pane) */
  .cells { display: grid; grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr)); grid-auto-rows: var(--rowh); gap: 10px; align-content: start; padding: 2px; }
  .cell { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 4px; border-radius: var(--radius-md); border: 1px solid transparent; background: transparent; text-align: left; color: var(--muted-foreground); font-size: 11px; height: var(--rowh); }
  .cell:hover { background: var(--muted); }
  .cell.sel { background: var(--accent); border-color: var(--border); }
  .cell.cur { border-color: var(--primary); }
  .box { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 3 / 2; border-radius: var(--radius-sm); background: var(--muted); border: 1px solid var(--border); overflow: hidden; }
  .box img { width: 100%; height: 100%; object-fit: contain; }
  .cell.off .box img { opacity: .4; }
  .cell.off .nm { text-decoration: line-through; }
  .nm { height: 16px; line-height: 16px; }
  .loupe { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
  .lbar { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .lbody { flex: 1; min-height: 0; display: flex; gap: 14px; }
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--stage, #1C1A18); border-radius: var(--radius-lg); overflow: hidden; }
  .stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .side { width: 232px; flex-shrink: 0; display: flex; flex-direction: column; gap: 16px; overflow: auto; padding-right: 4px; }
</style>
