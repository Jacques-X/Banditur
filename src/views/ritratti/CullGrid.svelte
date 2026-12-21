<script>
  // Ritratti culling: the thumbnail grid and the loupe (same pane, no modal). The scan and the choices live in
  // scan.svelte.js, the decisions in cull.js; this file is only the screen. The look preview (Dawl, Sħana, Kuntrast) is the
  // same curves the export applies: one SVG feComponentTransfer per look with a 65-point table for each of R, G and B, in sRGB.
  // The album cover editor (C) opens in this same pane.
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
      if (t.type === 'range') return; // the slider keeps its own arrows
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
    if (lower === 'p') setManual('keep');
    else if (lower === 'x') setManual('reject');
    else if (lower === 'u') setManual(null);
    else if (k === '[') bump(-1);
    else if (k === ']') bump(+1);
    else if (k === '0') { checkpoint(); setGamma(null); }
    else if (lower === 'c') openCover();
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
      <span class="small">Qed jaqra r-ritratti… {scan.count}{scan.total ? ` / ${scan.total}` : ''}</span>
      <div class="progress grow" aria-hidden="true"><span style="width: {pct}%"></span></div>
      <button class="btn sm" type="button" onclick={stopScan}>Ikkanċella</button>
    </div>
  {:else if scan.error}
    <div class="notice danger">{scan.error} <button class="link" type="button" onclick={() => ensureScan(scan.dir, scan.source)}>Erġa’ pprova</button></div>
  {:else if scan.cancelled}
    <div class="notice warn">L-iskan twaqqaf. Mingħajru, it-tħaddim jiddeċiedi waħdu dwar duplikati u mċajpra. <button class="link" type="button" onclick={() => ensureScan(scan.dir, scan.source)}>Skennja mill-ġdid</button></div>
  {/if}

  {#if !items.length}
    {#if !scan.running && !scan.error && !scan.cancelled}<div class="empty idle"><span>L-ebda ritratt f’dan il-folder.</span></div>{/if}
  {:else if cover && cur >= 0}
    {#key items[cur].path}
      <CoverEditor item={items[cur]} look={lookOf(cur)} saved={scan.edits.cover} folder={scan.dir} {output} onsave={saveCover} onclose={closeCover} />
    {/key}
  {:else if loupe && cur >= 0}
    {@const st = states[cur]}
    {@const it = items[cur]}
    <div class="loupe">
      <div class="lbar">
        <button class="btn sm" type="button" onclick={() => { loupe = false; root?.focus(); }}>← Lura (Esc)</button>
        <strong class="truncate" title={it.path}>{it.name}</strong>
        <span class="muted small mono">{pos + 1} / {vis.length}</span>
        <span class="spacer"></span>
        <span class="muted small">nitidezza {Math.round(it.sharp)}{st.auto === 'duplicate' && st.of ? ` · duplikat ta’ ${st.of}` : ''}</span>
        {#if badge(st)}<span class="pill {st.manual === 'reject' ? 'danger' : 'warn'}">{badge(st)}</span>{/if}
      </div>
      <div class="lbody">
        <div class="stage">
          {#if bigSrc}<img src={bigSrc} alt={it.name} style:filter={filterOf(cur)} />{/if}
        </div>
        <aside class="side">
          <div class="field">
            <div class="lrow"><span class="label">Dawl</span><span class="spacer"></span><span class="mono small">{auto(cur) ? 'Awto' : gammaLabel(gOf(cur))}</span></div>
            <input type="range" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={sliderValue(cur)} aria-label="Dawl"
              onpointerdown={checkpoint} onkeydown={checkpoint}
              oninput={(e) => setGamma(gammaOf(+e.currentTarget.value))}
              onpointerup={() => root?.focus()} />
            <div class="lrow">
              <button class="link small" type="button" onclick={() => { checkpoint(); setGamma(null); }}>Awto (0)</button>
            </div>
          </div>
          <div class="field">
            <div class="lrow"><span class="label">Sħana</span><span class="spacer"></span><span class="mono small">{signed(lookValue(cur, 'warm'))}</span>
              {#if lookValue(cur, 'warm')}<button class="link small" type="button" aria-label="Sħana: erġa’ għal 0" onclick={() => { checkpoint(); setLook('warm', 0); }}>Erġa' 0</button>{/if}</div>
            <input type="range" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'warm')} aria-label="Sħana (kiesaħ — sħun)"
              onpointerdown={checkpoint} onkeydown={checkpoint}
              oninput={(e) => setLook('warm', +e.currentTarget.value)}
              onpointerup={() => root?.focus()} />
          </div>
          <div class="field">
            <div class="lrow"><span class="label">Kuntrast</span><span class="spacer"></span><span class="mono small">{signed(lookValue(cur, 'contrast'))}</span>
              {#if lookValue(cur, 'contrast')}<button class="link small" type="button" aria-label="Kuntrast: erġa’ għal 0" onclick={() => { checkpoint(); setLook('contrast', 0); }}>Erġa' 0</button>{/if}</div>
            <input type="range" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'contrast')} aria-label="Kuntrast"
              onpointerdown={checkpoint} onkeydown={checkpoint}
              oninput={(e) => setLook('contrast', +e.currentTarget.value)}
              onpointerup={() => root?.focus()} />
          </div>
          <div class="field">
            <div class="lrow"><span class="label" title="Ombri: ħeles id-dellijiet, mingħajr ma tbiddel il-bjad">Ombri</span><span class="spacer"></span><span class="mono small">{signed(lookValue(cur, 'shadows'))}</span>
              {#if lookValue(cur, 'shadows')}<button class="link small" type="button" aria-label="Ombri: erġa’ għal 0" onclick={() => { checkpoint(); setLook('shadows', 0); }}>Erġa' 0</button>{/if}</div>
            <input type="range" min={SLIDER_MIN} max={SLIDER_MAX} step={SLIDER_STEP} value={lookValue(cur, 'shadows')} aria-label="Ombri"
              onpointerdown={checkpoint} onkeydown={checkpoint}
              oninput={(e) => setLook('shadows', +e.currentTarget.value)}
              onpointerup={() => root?.focus()} />
          </div>
          <div class="field">
            <div class="lrow"><span class="label" title="Iddawwar ir-ritratt b’ din l-angolu (+ = lejn ix-xellug). Il-kantunieri sewda jitqattgħu awtomatikament">Angolu</span><span class="spacer"></span><span class="mono small">{lookValue(cur, 'angle') ? `${lookValue(cur, 'angle') > 0 ? '+' : ''}${lookValue(cur, 'angle').toFixed(2)}°` : '0°'}</span>
              {#if lookValue(cur, 'angle')}<button class="link small" type="button" aria-label="Angolu: erġa’ għal 0" onclick={() => { checkpoint(); setLook('angle', 0); }}>Erġa' 0</button>{/if}</div>
            <input type="range" min="-10" max="10" step="0.25" value={lookValue(cur, 'angle')} aria-label="Angolu"
              onpointerdown={checkpoint} onkeydown={checkpoint}
              oninput={(e) => setLook('angle', +e.currentTarget.value)}
              onpointerup={() => root?.focus()} />
          </div>
          <div class="field">
            <div class="lrow"><span class="label" title="Qtugħ mill-ġnub, b’perċentwal tal-ġnub tar-ritratt">Qtugħ</span><span class="spacer"></span>
              {#if states[cur]?.crop}<button class="link small" type="button" aria-label="Qtugħ: erġa’ kollu" onclick={() => { checkpoint(); setLook('crop', null); }}>Erġa' kollu</button>{/if}</div>
            {#each [['Minn xellug', 0], ['Minn fuq', 1], ['Minn lemin', 2], ['Minn isfel', 3]] as [label, side]}
              <div class="lrow small"><span class="muted">{label}</span><span class="spacer"></span><span class="mono small">{Math.round(cropOf(cur)[side] * 100)}%</span></div>
              <input type="range" min="0" max="40" step="1" value={Math.round(cropOf(cur)[side] * 100)} aria-label={`Qtugħ ${label.toLowerCase()}`}
                onpointerdown={checkpoint} onkeydown={checkpoint}
                oninput={(e) => setCrop(side, +e.currentTarget.value)}
                onpointerup={() => root?.focus()} />
            {/each}
          </div>
          <div class="field">
            <div class="lrow">
              <span class="spacer"></span>
              <button class="btn sm" type="button" onpointerdown={() => (compare = true)} onpointerup={() => (compare = false)} onpointerleave={() => (compare = false)} onpointercancel={() => (compare = false)}>⟷ Żomm biex tqabbel</button>
            </div>
            <p class="muted small">L-oriġinal ma jinbidilx; id-dawl, is-sħana u l-kuntrast jitfgħu biss fl-output.</p>
          </div>
          <div class="acts">
            <button class="btn" type="button" aria-pressed={isKept(st)} onclick={() => setManual('keep')}>Żomm (P)</button>
            <button class="btn" type="button" aria-pressed={st.manual === 'reject'} onclick={() => setManual('reject')}>Warrab (X)</button>
          </div>
          <button class="link small" type="button" onclick={() => setManual(null)}>Erġa’ awtomatiku (U)</button>
          <div class="field">
            <button class="btn" type="button" disabled={!album.path} onclick={openCover}
              title={album.path ? 'Ħu din ir-ritratt għall-album cover (C)' : 'Agħżel overlay fis-Settings → Watermarks'}>Album cover (C)</button>
            {#if !album.path}<p class="muted small">Għad m’hemmx overlay. <button class="link small" type="button" onclick={() => openSettings('marki')}>Settings → Watermarks</button></p>{/if}
          </div>
        </aside>
      </div>
    </div>
  {:else}
    <div class="chips" role="group" aria-label="Filtru">
      {#each CHIPS as [f, label]}
        <button class="chip" type="button" aria-pressed={filter === f} onclick={() => { filter = f; }}>{label} {counts[f]}</button>
      {/each}
      <span class="spacer"></span>
      <button class="btn sm" type="button" disabled={!suggested.length} onclick={rejectSuggested}
        title="Warrab id-duplikati u l-mċajpra kollha li ssuġġerixxa l-iskan; {keys('⌘Z')} iġibhom lura">Warrab is-suġġeriti ({suggested.length})</button>
      <label class="check small"><input type="checkbox" bind:checked={hideOff} />Aħbi l-imwarrba</label>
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
            {#if items[i].error}<span class="err small">Ma nqarax</span>
            {:else}<img src={fileSrc(items[i].thumb)} alt="" loading="lazy" decoding="async" style:filter={filterOf(i)} />{/if}
            {#if b}<span class="badge {st.manual === 'reject' || st.auto === 'error' ? 'danger' : 'warn'}">{b}</span>{/if}
            {#if hasOwnLook(st) && isKept(st)}<span class="sun" title={ownValues(st)}>☀</span>{/if}
            {#if scan.edits.cover?.name === items[i].name}<span class="cvr" title="Album cover">Cover</span>{/if}
          </span>
          <span class="nm truncate">{items[i].name}</span>
        </button>
      {/each}
     </div>
    </div>
    <p class="muted small keys">P żomm · X warrab · U awtomatiku · [ ] dawl · C album cover · Space/Enter loupe · ⇧ għażla · {keys('⌘Z')} undo · {photoCount(counts.kept)} miżmuma</p>
  {/if}
</div>

<style>
  .cull { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; outline: none; }
  .defs { position: absolute; width: 0; height: 0; overflow: hidden; }
  .scanbar { display: flex; align-items: center; gap: 12px; }
  .grow { flex: 1; }
  .chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .grid { flex: 1; min-height: 0; overflow: auto; }
  /* the spacers are padding of this inner grid (padding on the flex item itself would stop it shrinking to the pane) */
  .cells { display: grid; grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr)); grid-auto-rows: var(--rowh); gap: 10px; align-content: start; padding: 2px; }
  .cell { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 4px; border-radius: 8px; border: 1px solid transparent; background: transparent; text-align: left; color: var(--lg-muted); font-size: 11px;
    height: var(--rowh); }
  .cell:hover { background: var(--hover); }
  .cell.sel { background: var(--accent-soft); border-color: var(--accent-soft-2); }
  .cell.cur { border-color: var(--lg-accent); }
  .box { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 3 / 2; border-radius: 6px; background: var(--bg-sunken); border: 1px solid var(--line); overflow: hidden; }
  .box img { width: 100%; height: 100%; object-fit: contain; }
  .cell.off .box img { opacity: .4; }
  .cell.off .nm { text-decoration: line-through; }
  .nm { height: 16px; line-height: 16px; }
  .err { color: var(--danger-fg); }
  .badge { position: absolute; left: 4px; top: 4px; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; }
  .badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
  .badge.danger { background: var(--danger-bg); color: var(--danger-fg); }
  .sun { position: absolute; right: 4px; top: 2px; font-size: 12px; color: var(--accent-fg); background: var(--bg); border-radius: 8px; padding: 0 4px; }
  .cvr { position: absolute; left: 4px; bottom: 4px; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; background: var(--accent-fill); color: var(--on-accent); }
  .keys { margin: 0; }
  .loupe { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
  .lbar { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .lbody { flex: 1; min-height: 0; display: flex; gap: 14px; }
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--stage); border-radius: 10px; overflow: hidden; }
  .stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .side { width: 220px; flex-shrink: 0; display: flex; flex-direction: column; gap: 14px; overflow: auto; }
  .lrow { display: flex; align-items: center; gap: 8px; }
  .acts { display: flex; gap: 8px; }
  .acts .btn { flex: 1; }
  .acts .btn[aria-pressed="true"] { border-color: var(--lg-accent); background: var(--accent-soft); }
  input[type="range"] { width: 100%; accent-color: var(--lg-accent); }
</style>
