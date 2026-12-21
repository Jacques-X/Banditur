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
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as RadioGroup from '$lib/components/ui/radio-group/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { Separator } from '$lib/components/ui/separator/index.js';
  import { Image as ImageIcon } from '@lucide/svelte';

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
    <Card.Root>
      <Card.Header>
        <Card.Title>Il-pjan</Card.Title>
        <Card.Description>{counts.raw && counts.images ? `${counts.raw} RAW · ${counts.images} JPG/PNG` : source === 'raw' ? `${photoCount(counts.raw)} RAW` : source === 'jpg' ? `${photoCount(counts.images)} JPG/PNG` : ''}</Card.Description>
      </Card.Header>
      <Card.Content class="grid gap-4">
        {#if both}
          <ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="Liema files" value={use} onValueChange={(v) => v && (use = v)}>
            <ToggleGroup.Item value="raw" class="flex-1">Uża r-RAW</ToggleGroup.Item>
            <ToggleGroup.Item value="jpg" class="flex-1">Uża l-JPGs</ToggleGroup.Item>
          </ToggleGroup.Root>
        {/if}
        <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt class="text-muted-foreground">Daqs</dt><dd>{Number(maxDim) ? `${maxDim} px` : 'Original'} · kwalità {quality}%</dd>
          <dt class="text-muted-foreground">Watermark</dt><dd>{watermark ? (picked ? `${picked.name} · ${picked.pack}` : 'Għad ma ntgħażilx') : 'Le'}</dd>
          <dt class="text-muted-foreground">Fejn</dt><dd class="truncate" title={output}>{output ? baseName(output) : '—'}</dd>
        </dl>
        {#if shown.length}
          <div class="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2" aria-label="L-ewwel ritratti">
            {#each shown as f (f)}
              <div class="text-muted-foreground grid min-w-0 gap-1 text-xs" title={baseName(f)}>
                {#if source === 'jpg'}<img class="bg-muted aspect-[3/2] w-full rounded-md border object-cover" src={fileSrc(f)} alt="" loading="lazy" />{:else}<span class="bg-muted text-foreground grid aspect-[3/2] w-full place-items-center rounded-md border font-semibold">{(f.match(/\.([^./\\]+)$/)?.[1] || '').toUpperCase()}</span>{/if}
                <span class="truncate">{baseName(f)}</span>
              </div>
            {/each}
          </div>
        {/if}
      </Card.Content>
    </Card.Root>
  {:else}
    <Empty.Root><Empty.Header><Empty.Media variant="icon"><ImageIcon /></Empty.Media><Empty.Description>Agħżel folder ta’ ritratti jew RAW, imbagħad ibda. Il-progress u l-log jidhru hawn.</Empty.Description></Empty.Header></Empty.Root>
  {/if}
{/snippet}

<div class="tool bg-background text-foreground" data-sc>
  <section class="flex w-[420px] shrink-0 flex-col border-r" aria-label="Settings tax-xogħol">
    <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-5">
      <h1 class="text-xl font-semibold tracking-tight">Album</h1>

      <Field.Group>
        <FolderField id="rt-in" label="Minn" bind:value={input} onpick={setInput} error={errors.input} placeholder="Agħżel jew waqqa' folder…" />
        <FolderField id="rt-out" label="Fejn" bind:value={output} placeholder="Ħdejn il-folder tar-ritratti" />

        <Field.Field>
          <div class="flex items-center gap-2">
            <Field.Field orientation="horizontal" class="flex-1">
              <Checkbox id="rt-wm" bind:checked={watermark} />
              <Field.Label for="rt-wm">Żid watermark</Field.Label>
            </Field.Field>
            <Button variant="link" size="sm" class="h-auto px-0" onclick={() => (packsOpen = true)}>Immaniġġja l-watermarks</Button>
          </div>
          {#if watermark}
            {#if !marks.loaded}
              <Field.Description>Qed jgħabbi…</Field.Description>
            {:else if !markCount()}
              <Alert.Root><Alert.Description>{WM.none_installed} <Button variant="link" size="sm" class="h-auto px-0" onclick={() => (packsOpen = true)}>Import pack</Button></Alert.Description></Alert.Root>
            {:else}
              <RadioGroup.Root value={marks.selected} onValueChange={(v) => { select(v); errors.mark = ''; }} aria-label="Watermark" class="-m-0.5 grid max-h-64 grid-cols-2 gap-2 overflow-auto p-0.5">
                {#each marks.packs.filter((p) => p.watermarks.length) as p (p.id)}
                  {#each p.watermarks as w (w.id)}
                    {@const v = `${p.id}/${w.id}`}
                    <Field.Label for="mk-{v}" title={`${p.name}: ${w.name}`} class="has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent w-full! min-w-0 rounded-lg border p-3 font-normal">
                      <Field.Content class="min-w-0"><Field.Title class="truncate">{p.name}</Field.Title><Field.Description class="truncate">{w.name}</Field.Description></Field.Content>
                      <RadioGroup.Item value={v} id="mk-{v}" />
                    </Field.Label>
                  {/each}
                {/each}
              </RadioGroup.Root>
            {/if}
            {#if errors.mark}<Field.Error>{errors.mark}</Field.Error>{/if}
          {/if}
        </Field.Field>

        <ImageOptions id="rt-q" bind:quality bind:maxDim sizes={SIZES} />

        <Separator />

        <Field.Set>
          <Field.Legend variant="label">Ukoll</Field.Legend>
          <Field.Group class="gap-3">
            <Field.Field orientation="horizontal" title="Jaqbeż ritratt li jixbah ieħor fl-istess folder"><Checkbox id="o-dedupe" bind:checked={dedupe} /><Field.Label for="o-dedupe" class="font-normal">Aqbeż duplikati<span class="text-muted-foreground"> · fil-folder kollu</span></Field.Label></Field.Field>
            <Field.Field orientation="horizontal" title="Ritratti skuri jitqabblu ma’ dawl normali; tista’ tagħmel dan ukoll ħdejn kull ritratt fil-grid"><Checkbox id="o-bright" bind:checked={bright} /><Field.Label for="o-bright" class="font-normal">Dawwal ir-ritratti skuri<span class="text-muted-foreground"> · lejn neutral</span></Field.Label></Field.Field>
            {#if bright}<Field.Description>Biss ir-ritratti skuri jitgħaddlu, b’mod bil-mod; l-abjad jibqa’ abjad. Id-dawl jidher fil-grid.</Field.Description>{/if}
            <Field.Field orientation="horizontal" title="Iddawwar ir-ritratt sa fejn l-orizzont ikun ixxell, u jaqta’ l-kantunieri sewda. Tista’ tikkoreġi ħdejn kull ritratt fil-grid, b’Angolu u Qtugħ"><Checkbox id="o-straight" bind:checked={straighten} /><Field.Label for="o-straight" class="font-normal">Iddawwar ir-ritratti mejlin<span class="text-muted-foreground"> · ixxell l-orizzont</span></Field.Label></Field.Field>
            <Field.Field orientation="horizontal" title="Ritratti mċajpra jitneħħew mill-għażla awtomatika (ara Aqbeż mċajpra)"><Checkbox id="o-blur" checked={!!blur} onCheckedChange={(v) => { blur = v ? 'normal' : null; }} /><Field.Label for="o-blur" class="font-normal">Aqbeż mċajpra<span class="text-muted-foreground"> · barra mill-fokus</span></Field.Label></Field.Field>
            {#if blur}
              <ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="Sensittività tal-mċajpar" value={blur} onValueChange={(v) => v && (blur = v)}>
                {#each Object.entries(BLUR_NAMES) as [k, l]}<ToggleGroup.Item value={k} class="flex-1">{l}</ToggleGroup.Item>{/each}
              </ToggleGroup.Root>
              <Field.Description>Tinqara l-aktar parti nitida tal-ritratt, mela sfond mċajpar f’portrait ma jgħoddx.</Field.Description>
            {/if}
            {#if source === 'raw' && (watermark || dedupe || blur || bright || straighten)}
              <Field.Field orientation="horizontal"><Checkbox id="o-keep" bind:checked={keepJpg} /><Field.Label for="o-keep" class="font-normal">Żomm JPGs sħaħ tar-RAW<span class="text-muted-foreground"> · aktar bil-mod</span></Field.Label></Field.Field>
              {#if plan.keptJpg}<Field.Description>L-ewwel ir-RAW isiru JPG f’<span class="font-mono">{baseName(plan.keptJpg)}</span> (jinżammu), imbagħad jitwaħħal il-watermark.</Field.Description>{/if}
            {/if}
            <Field.Description>Tista’ tibdel kull ritratt fil-grid.</Field.Description>
          </Field.Group>
        </Field.Set>
      </Field.Group>
    </div>
    <footer class="shrink-0 border-t p-4">
      <Button size="lg" class="w-full" disabled={grouping || (!!cull && !cull.include.length)} onclick={run}>
        {grouping ? 'Qed jiċċekkja r-ritratti…' : runLabel({ count, queued: job.running, convertOnly: source === 'raw' && !cull && !(watermark || dedupe || blur || bright || straighten) })}
      </Button>
    </footer>
  </section>

  <section class="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-5">
    {#if gridReady && pane === 'grid'}
      {#if job.running || job.result}
        <div class="shrink-0"><Button variant="link" size="sm" class="h-auto px-0" onclick={() => { pane = 'job'; }}>{job.running ? 'Ara l-progress tax-xogħol' : 'Ara r-riżultat tal-aħħar xogħol'}</Button></div>
      {/if}
      <CullGrid {states} {bright} {output} />
    {:else}
      {#if gridReady}<div class="shrink-0"><Button variant="link" size="sm" class="h-auto px-0" onclick={() => { pane = 'grid'; }}>← Erġa’ għall-għażla tar-ritratti</Button></div>{/if}
      <JobPanel kind={['raw', 'marka']} idle="Agħżel folder ta’ ritratti jew RAW, imbagħad ibda. Il-progress u l-log jidhru hawn." plan={planView} />
    {/if}
  </section>
</div>

{#if packsOpen}<WatermarkPacks onclose={() => (packsOpen = false)} />{/if}

<style>
  .tool { flex: 1; min-height: 0; display: flex; }
</style>
