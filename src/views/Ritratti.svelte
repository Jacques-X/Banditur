<script>
  // Ritratti: one tool for a folder of photos — RAW files become JPGs, and the watermark, size and
  // duplicate skipping happen in the same run. What runs is decided by ritratti/plan.js; the
  // native work goes through the shared photo lane (lib/photojob.svelte.js).
  import { onMount, untrack } from 'svelte';
  import { resultFolder } from '../ui.js';
  import FolderField from '../components/FolderField.svelte';
  import ImageOptions from '../components/ImageOptions.svelte';
  import JobPanel from '../components/JobPanel.svelte';
  import WatermarkPacks from './marka/WatermarkPacks.svelte';
  import { marks, refreshPacks, select, markCount } from './marka/packs.svelte.js';
  import { start, ensureListening, job } from '../lib/photojob.svelte.js';
  import CullGrid from './ritratti/CullGrid.svelte';
  import { scan, ensureScan, resetScan, stopScan } from './ritratti/scan.svelte.js';
  import { decide, groupDuplicates, buildStates, runSelection } from './ritratti/cull.js';
  import { invoke, onDragDrop, baseName, fileSrc, allowFolder } from '../lib/tauri.js';
  import { ls } from '../lib/app.svelte.js';
  import { dirname } from '../lib/paths.js';
  import { handoff } from '../lib/handoff.svelte.js';
  import { countFiles, sourceOf, planRun, runLabel, previewFiles, photoCount } from './ritratti/plan.js';
  const BLUR_NAMES = { light: 'Ħafifa', normal: 'Normali', strict: 'Stretta' };
  import { ERR, WM } from '../strings.js';

  let { active } = $props();
  const saved = ls.json('banditur_marka_opts', {});
  let input = $state('');
  let output = $state('');
  let counts = $state(null); // { raw, images } of the chosen folder
  let files = $state([]);    // the folder's media files (for the preview grid)
  let use = $state('raw');   // a folder with both kinds: which to use
  let watermark = $state(saved.watermark ?? true);
  let quality = $state(saved.quality ?? 85);
  let maxDim = $state(saved.maxDim ?? 2048);
  let dedupe = $state(ls.get('banditur_dedupe', '0') === '1');
  let bright = $state(ls.get('banditur_bright', '0') === '1');
  let keepJpg = $state(ls.get('banditur_keep_jpg', '0') === '1');
  let straighten = $state(ls.get('banditur_straighten', '0') === '1');
  let blur = $state(['light', 'normal', 'strict'].includes(ls.get('banditur_blur', '')) ? ls.get('banditur_blur', '') : null);
  let packsOpen = $state(false);
  let errors = $state({});

  onMount(() => { ensureListening(); refreshPacks(); });
  $effect(() => { ls.set('banditur_marka_opts', JSON.stringify({ watermark, quality, maxDim })); });
  $effect(() => { ls.set('banditur_dedupe', dedupe ? '1' : '0'); });
  $effect(() => { ls.set('banditur_blur', blur || ''); });
  $effect(() => { ls.set('banditur_bright', bright ? '1' : '0'); });
  $effect(() => { ls.set('banditur_keep_jpg', keepJpg ? '1' : '0'); });
  $effect(() => { ls.set('banditur_straighten', straighten ? '1' : '0'); });

  // The scan starts by itself when a folder (or RAW/JPG) is chosen; the grid shows it, the run reuses its decisions.
  $effect(() => { const d = input, s = source; void scan.epoch; if (d && s) untrack(() => ensureScan(d, s)); });
  const scanned = $derived(scan.dir === input && scan.source === source);
  let groups = $state.raw(null);
  $effect(() => {
    const items = scan.items;
    const ready = scanned && scan.done;
    groups = null;
    if (!ready) return;
    let cancelled = false, worker, timer;
    const fallback = () => {
      worker?.terminate();
      // Yield before the synchronous fallback, so the pending state can paint.
      timer = setTimeout(() => { if (!cancelled) groups = groupDuplicates(items); }, 0);
    };
    try {
      worker = new Worker(new URL('./ritratti/cull-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (event) => { if (!cancelled) groups = event.data; worker.terminate(); };
      worker.onerror = fallback;
      worker.onmessageerror = fallback;
      worker.postMessage(items);
    } catch { fallback(); }
    return () => { cancelled = true; clearTimeout(timer); worker?.terminate(); };
  });
  const grouping = $derived(scanned && scan.done && !groups);
  // Duplicates and blur are decided once the scan is complete; the switches re-decide at once, without a rescan.
  const decisions = $derived(groups ? decide(scan.items, { dedupe, blur, groups }) : scan.items.map(() => ({ auto: 'keep', of: null, group: -1 })));
  const states = $derived(buildStates(scan.items, decisions, scan.edits));
  const cull = $derived(scanned && scan.done && groups && scan.items.length ? runSelection(scan.items, states) : null);
  const gridReady = $derived(scanned && (scan.items.length > 0 || scan.running || !!scan.error || scan.cancelled));
  let pane = $state('grid'); // 'grid' | 'job': the culling grid or the progress/log of the last run

  // A folder dropped on the window (or a RAW file's folder) becomes the source.
  onMount(() => onDragDrop(p => {
    if (!active || p.type !== 'drop' || !p.paths?.[0]) return;
    const first = p.paths[0];
    setInput(/\.[a-z0-9]{2,5}$/i.test(first) ? dirname(first) : first);
  }));
  $effect(() => { if (handoff.ritrattiInput) { setInput(handoff.ritrattiInput); handoff.ritrattiInput = ''; } });

  async function setInput(p) {
    resetScan(); pane = 'grid';
    allowFolder(p);
    input = p; output = resultFolder(p); errors = {}; counts = null; files = [];
    try { files = await invoke('list_media_files', { path: p }); counts = countFiles(files); } catch { counts = null; files = []; }
  }

  const source = $derived(counts ? sourceOf(counts, use) : null);
  const both = $derived(!!(counts?.raw && counts?.images));
  const count = $derived(cull ? cull.include.length : source === 'raw' ? counts?.raw || 0 : source === 'jpg' ? counts?.images || 0 : 0);
  const shown = $derived(previewFiles(files, source));
  const picked = $derived(marks.packs.flatMap(p => p.watermarks.map(w => ({ ...w, pack: p.name, v: `${p.id}/${w.id}` }))).find(m => m.v === marks.selected));
  const SIZES = [[1080, '1080'], [1600, '1600'], [2048, '2048'], [4096, '4096'], [0, 'Oriġinali']];
  const plan = $derived(planRun({ input, output, counts: counts || { raw: 0, images: 1 }, use, watermark, watermarkId: marks.selected, quality, maxDim, dedupe, blur, bright, straighten, keepJpg, cull }));

  async function run() {
    errors = {};
    if (grouping) return;
    if (!input) { errors.input = ERR.no_input_dir; return; }
    if (watermark && !marks.selected) { errors.mark = markCount() ? ERR.no_photographer : WM.none_installed; return; }
    // A scan still running holds the photo lane: stop it, and the run decides for itself (as before the grid existed).
    if (scan.running) await stopScan();
    const r = planRun({ input, output, counts: counts || { raw: 0, images: 1 }, use, watermark, watermarkId: marks.selected, quality, maxDim, dedupe, blur, bright, straighten, keepJpg, cull });
    if (r.error) { errors.input = r.error; return; }
    const [first, ...rest] = r.steps;
    pane = 'job';
    start(first.kind, first.cmd, first.args, rest);
  }
</script>

{#snippet planView()}
  {#if counts}
    <div class="plan card">
      <div class="ph"><strong>Il-pjan</strong><span class="muted small">{counts.raw && counts.images ? `${counts.raw} RAW · ${counts.images} JPG/PNG` : source === 'raw' ? `${photoCount(counts.raw)} RAW` : source === 'jpg' ? `${photoCount(counts.images)} JPG/PNG` : 'L-ebda ritratt f’dan il-folder'}</span></div>
      {#if both}
        <div class="seg" role="group" aria-label="Liema files">
          <button type="button" aria-pressed={use === 'raw'} onclick={() => { use = 'raw'; }}>Uża r-RAW</button>
          <button type="button" aria-pressed={use === 'jpg'} onclick={() => { use = 'jpg'; }}>Uża l-JPGs</button>
        </div>
      {/if}
      <dl class="facts">
        <dt>Daqs</dt><dd>{Number(maxDim) ? `${maxDim} px` : 'Original'} · kwalità {quality}%</dd>
        <dt>Watermark</dt><dd>{watermark ? (picked ? `${picked.name} · ${picked.pack}` : 'Għad ma ntgħażilx') : 'Le'}</dd>
        <dt>Fejn</dt><dd class="truncate" title={output}>{output ? baseName(output) : '—'}</dd>
      </dl>
      {#if shown.length}
        <div class="thumbs" aria-label="L-ewwel ritratti">
          {#each shown as f (f)}
            <div class="th" title={baseName(f)}>
              {#if source === 'jpg'}<img src={fileSrc(f)} alt="" loading="lazy" />{:else}<span class="ext">{(f.match(/\.([^./\\]+)$/)?.[1] || '').toUpperCase()}</span>{/if}
              <span class="nm truncate">{baseName(f)}</span>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <div class="empty idle"><span>Agħżel folder ta’ ritratti jew RAW, imbagħad ibda. Il-progress u l-log jidhru hawn.</span></div>
  {/if}
{/snippet}

<div class="tool">
  <section class="settings" aria-label="Settings tax-xogħol">
    <div class="form">
      <h1>Album</h1>

      <FolderField id="rt-in" label="Minn" bind:value={input} onpick={setInput} error={errors.input} placeholder="Agħżel jew waqqa' folder…" />
      <FolderField id="rt-out" label="Fejn" bind:value={output} placeholder="Ħdejn il-folder tar-ritratti" />

      <div class="field">
        <div class="lrow">
          <label class="check"><input type="checkbox" bind:checked={watermark} /><span class="label">Żid watermark</span></label>
          <span class="spacer"></span>
          <button class="link small" type="button" onclick={() => (packsOpen = true)}>Immaniġġja l-watermarks</button>
        </div>
        {#if watermark}
          {#if !marks.loaded}
            <p class="muted small">Qed jgħabbi…</p>
          {:else if !markCount()}
            <div class="notice warn">{WM.none_installed} <button class="link" type="button" onclick={() => (packsOpen = true)}>Import pack</button></div>
          {:else}
            <div class="marks" role="radiogroup" aria-label="Watermark">
              <div class="gl">
                {#each marks.packs.filter(p => p.watermarks.length) as p (p.id)}
                  {#each p.watermarks as w (w.id)}
                    {@const v = `${p.id}/${w.id}`}
                    <button type="button" role="radio" aria-checked={marks.selected === v} class="mark" title={`${p.name}: ${w.name}`} onclick={() => { select(v); errors.mark = ''; }}>
                      <strong class="truncate">{p.name}</strong>
                      <span class="muted small truncate">{w.name}</span>
                    </button>
                  {/each}
                {/each}
              </div>
            </div>
          {/if}
          {#if errors.mark}<span class="field-error" role="alert">{errors.mark}</span>{/if}
        {/if}
      </div>

      <ImageOptions id="rt-q" bind:quality bind:maxDim sizes={SIZES} />

      <fieldset class="also">
        <legend class="label">Ukoll</legend>
        <label class="check" title="Jaqbeż ritratt li jixbah ieħor fl-istess folder"><input type="checkbox" bind:checked={dedupe} />Aqbeż duplikati<span class="muted small"> · fil-folder kollu</span></label>
        <label class="check" title="Ritratti skuri jitqabblu ma’ dawl normali; tista’ tagħmel dan ukoll ħdejn kull ritratt fil-grid"><input type="checkbox" bind:checked={bright} />Dawwal ir-ritratti skuri<span class="muted small"> · lejn neutral</span></label>
        <label class="check" title="Iddawwar ir-ritratt sa fejn l-orizzont ikun ixxell, u jaqta’ l-kantunieri sewda. Tista’ tikkoreġi ħdejn kull ritratt fil-grid, b’Angolu u Qtugħ"><input type="checkbox" bind:checked={straighten} />Iddawwar ir-ritratti mejlin<span class="muted small"> · ixxell l-orizzont</span></label>
        <label class="check" title="Ritratti mċajpra jitneħħew mill-għażla awtomatika (ara Aqbeż mċajpra)"><input type="checkbox" checked={!!blur} onchange={e => { blur = e.currentTarget.checked ? 'normal' : null; }} />Aqbeż mċajpra<span class="muted small"> · barra mill-fokus</span></label>
        {#if bright}<p class="muted small">Biss ir-ritratti skuri jitgħaddlu, b’mod bil-mod; l-abjad jibqa’ abjad. Id-dawl jidher fil-grid.</p>{/if}
        {#if blur}
          <div class="seg" role="group" aria-label="Sensittività tal-mċajpar">
            {#each Object.entries(BLUR_NAMES) as [k, l]}<button type="button" aria-pressed={blur === k} onclick={() => { blur = k; }}>{l}</button>{/each}
          </div>
          <p class="muted small">Tinqara l-aktar parti nitida tal-ritratt, mela sfond mċajpar f’portrait ma jgħoddx.</p>
        {/if}
        <p class="muted small">Tista’ tibdel kull ritratt fil-grid.</p>
        {#if source === 'raw' && (watermark || dedupe || blur || bright || straighten)}
          <label class="check"><input type="checkbox" bind:checked={keepJpg} />Żomm JPGs sħaħ tar-RAW<span class="muted small"> · aktar bil-mod</span></label>
          {#if plan.keptJpg}<p class="muted small">L-ewwel ir-RAW isiru JPG f’<span class="mono">{baseName(plan.keptJpg)}</span> (jinżammu), imbagħad jitwaħħal il-watermark.</p>{/if}
        {/if}
      </fieldset>
    </div>
    <footer class="foot">
      <button class="btn primary lg" type="button" disabled={grouping || (!!cull && !cull.include.length)} onclick={run}>
        {grouping ? 'Qed jiċċekkja r-ritratti…' : runLabel({ count, queued: job.running, convertOnly: source === 'raw' && !cull && !(watermark || dedupe || blur || bright || straighten) })}
      </button>
    </footer>
  </section>

  <section class="out">
    {#if gridReady && pane === 'grid'}
      {#if job.running || job.result}
        <div class="swap"><button class="link small" type="button" onclick={() => { pane = 'job'; }}>{job.running ? 'Ara l-progress tax-xogħol' : 'Ara r-riżultat tal-aħħar xogħol'}</button></div>
      {/if}
      <CullGrid {states} {bright} {output} />
    {:else}
      {#if gridReady}<div class="swap"><button class="link small" type="button" onclick={() => { pane = 'grid'; }}>← Erġa’ għall-għażla tar-ritratti</button></div>{/if}
      <JobPanel kind={['raw', 'marka']} idle="Agħżel folder ta’ ritratti jew RAW, imbagħad ibda. Il-progress u l-log jidhru hawn." plan={planView} />
    {/if}
  </section>
</div>

{#if packsOpen}<WatermarkPacks onclose={() => (packsOpen = false)} />{/if}

<style>
  .tool { flex: 1; min-height: 0; display: flex; }
  .settings { width: 420px; flex-shrink: 0; border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; }
  .form { flex: 1; min-height: 0; overflow: auto; padding: 24px 24px 12px; display: flex; flex-direction: column; gap: 18px; }
  .foot { flex-shrink: 0; padding: 12px 24px 16px; border-top: 1px solid var(--line); background: var(--bg); }
  .foot .btn { width: 100%; }
  .also { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .also legend { padding: 0 0 4px; }
  .plan { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
  .ph { display: flex; align-items: baseline; gap: 10px; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; font-size: 13px; }
  .facts dt { color: var(--lg-muted); }
  .facts dd { margin: 0; font-weight: 500; min-width: 0; }
  .thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; }
  .th { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 11px; color: var(--lg-muted); }
  .th img, .th .ext { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 6px; background: var(--bg-sunken); border: 1px solid var(--line); display: grid; place-items: center; font-weight: 700; color: var(--fg-2); }
  .lrow { display: flex; align-items: center; gap: 8px; }
  .marks { max-height: 260px; overflow: auto; padding: 2px; }
  .gl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .mark { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 9px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--lg-card); color: var(--fg); min-width: 0; }
  .mark:hover { border-color: var(--line-strong); }
  .mark[aria-checked="true"] { border-color: var(--lg-accent); background: var(--accent-soft); }
  .seg { width: 100%; }
  .seg button { flex: 1; padding: 5px 4px; }
  .out { flex: 1; min-width: 0; min-height: 0; overflow: hidden; padding: 24px; background: var(--bg-sunken); display: flex; flex-direction: column; gap: 10px; }
  .swap { flex-shrink: 0; }
</style>
