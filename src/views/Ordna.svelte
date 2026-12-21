<script>
  // Ordna (Studio → Ordna): drop a pile of footage → two timelines for DaVinci Resolve (Main on track 1 with Secondary on track 2, and B-roll): Main (the continuous camera),
  // Secondary (the other camera's detached clips, lined up with Main by sound) and B-roll (the rest). The decisions
  // and the FCPXML are pure (views/ordna/ordna.js); sidecar/footage.py measures the clips and matches the sound.
  // Nothing is ever written next to the clips: the timeline files go to a folder you pick.
  import { onMount } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import VideoIcon from '@lucide/svelte/icons/video';
  import XIcon from '@lucide/svelte/icons/x';
  import { app, toast, confirm } from '../lib/app.svelte.js';
  import { invoke, listen, openDialog, onDragDrop, notify } from '../lib/tauri.js';
  import { OR, friendlyError } from '../strings.js';
  import { basename } from '../lib/paths.js';
  import * as O from './ordna/ordna.js';

  let { active } = $props();
  const uuid = () => crypto.randomUUID();

  let clips = $state([]);
  const firstBinId = uuid();
  let bins = $state([{ id: firstBinId, name: 'Kamera 1' }, { id: uuid(), name: 'Kamera 2' }]);
  let selectedBin = $state(firstBinId);
  let referenceBin = $state(firstBinId);
  let phase = $state('idle');        // idle | probe | sync
  let pct = $state(0);
  let status = $state('');
  let over = $state(false);
  let reqId = null;
  let finish = null;                 // settles the running job: { ok(payload), fail(message) }
  let stopped = false;
  let incompatible = $state(false);
  let syncFailed = $state(false);    // the last sound match ended in an error or was stopped: unmatched clips stay outside the timeline

  const busy = $derived(phase !== 'idle');
  const good = $derived(clips.filter((c) => !c.error));
  const broken = $derived(clips.filter((c) => c.error));
  const n = $derived(O.counts(clips));
  const tls = $derived(O.timelines(clips));
  const groups = $derived([
    { role: 'main', label: OR.roleMain, hint: OR.mainHint, tl: tls.main },
    { role: 'secondary', label: OR.roleSecondary, hint: OR.secondaryHint, tl: tls.secondary },
    { role: 'unmatched', label: OR.unmatched, hint: OR.unmatchedHint, tl: tls.unmatched },
    { role: 'broll', label: OR.roleBroll, hint: OR.brollHint, tl: tls.broll },
  ]);
  const waitingSync = $derived(tls.unmatched.items.some((x) => x.clip.audio && !x.clip.sync));   // still to be tried; the ones that failed go to B-roll on export
  const overlaps = $derived(O.overlappingMetadata(good.filter(c => c.role === 'main')));
  const orderWarnings = $derived(O.orderWarnings(good));
  const canRetry = $derived(good.some(c => c.role === 'main' && c.audio) && good.some(c => c.role === 'secondary' && c.audio));
  const canSync = $derived(!!O.syncJob(clips));
  const previewLength = $derived(Math.max(tls.main.length, tls.secondary.length, 1));

  const messageOf = (m) => (/--footage/.test(String(m)) ? OR.engineOld : friendlyError(String(m || '')));

  onMount(() => {
    const un = listen('footage-update', (e) => {
      const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
      if (!reqId || d.id !== reqId) return;
      if (d.type === 'progress') pct = Math.max(pct, Math.round(d.value));
      else if (d.type === 'status') status = d.message;
      else if (d.type === 'done') finish?.ok(d);
      else if (d.type === 'error') finish?.fail(messageOf(d.message));
      else if (d.type === 'cancelled') finish?.fail('cancelled');
    });
    return () => { un.then((f) => f()); };
  });

  /** Run one engine job; resolves with its `done` event. */
  async function runJob(job, kind, text) {
    phase = kind; pct = 0; status = text; stopped = false; app.busy.export = true;
    reqId = uuid();
    const ended = new Promise((ok, fail) => { finish = { ok, fail: (m) => fail(new Error(m)) }; });
    try {
      await invoke('footage_run', { job, requestId: reqId });
      return await ended;
    } finally { phase = 'idle'; reqId = null; finish = null; app.busy.export = false; }
  }

  // ── adding footage ───────────────────────────────────────────────────────
  async function add(paths) {
    if (busy) return;
    let files;
    try { files = O.videoPaths(await invoke('footage_expand', { paths })); } catch (e) { toast(String(e), 'error'); return; }
    const have = new Set(clips.map((c) => c.path));
    files = files.filter((p) => !have.has(p));
    if (!files.length) { toast(OR.none, 'warn'); return; }
    try {
      const done = await runJob({ op: 'probe', paths: files }, 'probe', OR.probing);
      const auto = selectedBin === '__auto';
      const fresh = done.clips.map((raw) => ({ ...O.clipFrom(raw, uuid()), binId: auto ? null : selectedBin, role: selectedBin === referenceBin ? 'main' : 'secondary', manual: !auto }));
      if (auto) {
        O.autoGroup([...clips, ...fresh], bins);
        if (!good.length) {
          const totals = bins.map(b => ({ id: b.id, length: fresh.reduce((n, c) => n + (c.binId === b.id ? c.duration : 0), 0) }));
          referenceBin = totals.sort((a, b) => b.length - a.length)[0].id;
        }
        for (const c of fresh) c.role = c.binId === referenceBin ? 'main' : 'secondary';
      }
      clips = [...clips, ...fresh];
      if (fresh.some(c => c.role === 'main')) O.invalidateSync(clips);
      const bad = fresh.filter((c) => c.error).length;
      toast(OR.added(fresh.length - bad), 'ok');
      if (bad) toast(OR.unreadable(bad), 'warn');
    } catch (e) { fail(e); return; }
  }

  /** Line the Secondary clips' sound up with Main (only those with no answer yet). */
  async function syncMissing(ids, force = false) {
    // Preserve the last successful placement if a retry is cancelled.
    const input = force ? O.retrySync(clips.map(c => ({ ...c })), ids) : clips;
    const job = O.syncJob(input);
    if (!job) return;
    if (Array.isArray(ids)) { job.clips = job.clips.filter(c => ids.includes(c.id)); if (!job.clips.length) return; }
    try {
      const done = await runJob(job, 'sync', OR.syncing);
      incompatible = done.pipeline !== O.PIPELINE;
      if (incompatible) {
        syncFailed = true;
        toast(OR.oldMatcher, 'error');
        return;
      }
      if (force) O.retrySync(clips, done.results.map(r => r.id));
      O.applySync(clips, done.results);
      syncFailed = false;
    } catch (e) { syncFailed = true; fail(e); }
  }

  function fail(e) {
    if (e?.message === 'cancelled' || stopped) { toast(OR.cancelled, 'warn'); return; }
    toast(messageOf(e?.message || e), 'error');
  }

  async function cancelJob() {
    stopped = true;
    try { await invoke('cancel_footage'); } catch (e) { toast(String(e), 'error'); }
  }

  async function pickFolder() {
    const p = await openDialog({ directory: true, multiple: false, title: OR.pickFolder });
    if (p) add([p]);
  }
  async function pickFiles() {
    const p = await openDialog({ multiple: true, filters: [{ name: 'Video / Ordna', extensions: O.VIDEO_EXT }] });
    if (p) add(Array.isArray(p) ? p : [p]);
  }
  onMount(() => onDragDrop((p) => {
    if (!active) return;
    if (p.type === 'enter' || p.type === 'over') over = true;
    else if (p.type === 'leave') over = false;
    else if (p.type === 'drop') { over = false; if (p.paths?.length) add(p.paths); }
  }));

  // ── editing the result ───────────────────────────────────────────────────
  function assignBin(c, binId) {
    const wasMain = c.role === 'main';
    c.binId = binId; if (c.role !== 'broll') c.role = binId === referenceBin ? 'main' : 'secondary'; c.manual = true; c.auto = false; c.sync = null; c.tried = false; c.frameAdjustment = 0;
    if (wasMain || c.role === 'main') O.invalidateSync(clips);
  }
  function setReference(id) {
    referenceBin = id;
    for (const c of clips) if (!c.error && c.role !== 'broll') c.role = c.binId === id ? 'main' : 'secondary';
    O.invalidateSync(clips);
  }
  function setBroll(c, excluded) {
    const wasMain = c.role === 'main';
    c.role = excluded ? 'broll' : (c.binId === referenceBin ? 'main' : 'secondary');
    c.manual = true; c.auto = false; c.sync = null; c.tried = false; c.frameAdjustment = 0;
    if (wasMain || c.role === 'main') O.invalidateSync(clips);
  }
  function addBin() { const b = { id: uuid(), name: `Kamera ${bins.length + 1}` }; bins = [...bins, b]; selectedBin = b.id; }
  async function retry(ids) { await syncMissing(ids, true); }
  function adjust(c, frames) { O.adjustFrames(c, frames, O.sequenceFormat(clips).fps); }
  async function copyReport() {
    try { await navigator.clipboard.writeText(O.report(clips)); toast(OR.reportDone, 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
  }
  const remove = (id) => { const main = clips.find((c) => c.id === id)?.role === 'main'; clips = clips.filter((c) => c.id !== id); if (main) O.invalidateSync(clips); };
  const reset = () => { clips = []; syncFailed = false; incompatible = false; bins = [{ id: uuid(), name: 'Kamera 1' }, { id: uuid(), name: 'Kamera 2' }]; selectedBin = referenceBin = bins[0].id; };

  // ── export ───────────────────────────────────────────────────────────────
  const today = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  async function exportAll() {
    if (good.some(c => c.role === 'secondary') && !good.some(c => c.role === 'main')) { toast(OR.needReference, 'warn'); return; }
    const files = O.exportFiles(clips);
    if (!files.length) return;
    if ((waitingSync || overlaps.length) && !await confirm(waitingSync ? OR.exportUnmatched(tls.unmatched.items.filter((x) => x.clip.audio && !x.clip.sync).length) : OR.overlapWarning, { yes: OR.export, no: OR.cancel })) return;
    const dir = await openDialog({ directory: true, multiple: false, title: OR.exportTitle });
    if (!dir) return;
    try {
      const written = await invoke('footage_save', { dir, base: `Ordna ${today()}`, files });
      toast(OR.exported(written.length), 'ok');
      notify(OR.title, OR.exported(written.length));
      if (written[0]) invoke('reveal_in_finder', { path: written[0] }).catch(() => {});
    } catch (e) { toast(`${OR.exportFailed} ${messageOf(e?.message || e)}`, 'error'); }
  }

  const when = (epoch) => new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const syncText = (c) => (c.role !== 'secondary' ? '' : c.frameAdjustment ? `${OR.manualPlacement} (${c.frameAdjustment > 0 ? '+' : ''}${Math.round(c.frameAdjustment * O.sequenceFormat(clips).fps)}f)` : !c.audio ? OR.syncNone : !c.sync ? OR.syncWait : c.sync.method === 'audio' ? OR.syncMatched : OR.unmatched);
</script>

<div class="bg-background text-foreground flex min-h-0 flex-1 flex-col" data-sc>
  <div class="flex flex-1 flex-col items-center overflow-y-auto p-6">
    <div class="flex w-full max-w-[860px] flex-col gap-4">
    <h1 class="text-xl font-semibold tracking-tight">Ordna</h1>
    <section aria-label={OR.cameras}>
    <Card.Root size="sm" class="shrink-0"><Card.Content class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <strong class="flex-1 font-medium">{OR.cameras}</strong>
        <Button variant={selectedBin === '__auto' ? 'secondary' : 'outline'} size="sm" aria-pressed={selectedBin === '__auto'} onclick={() => selectedBin = '__auto'} disabled={busy}>{OR.autoImport}</Button>
        <Button variant="outline" size="sm" onclick={addBin} disabled={busy}>{OR.addCamera}</Button>
      </div>
      <p class="text-muted-foreground text-xs">{OR.binHint}</p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2.5">
        {#each bins as bin (bin.id)}
          <div class="flex flex-col gap-2 rounded-lg border p-2.5 {selectedBin === bin.id ? 'border-primary' : ''}">
            <div class="flex items-center gap-2">
              <Input class="min-w-0 flex-1" aria-label={OR.cameraName} bind:value={bin.name} disabled={busy} />
              <span class="text-muted-foreground text-xs whitespace-nowrap">{OR.count(good.filter(c => c.binId === bin.id).length)}</span>
            </div>
            <div class="flex items-center gap-2">
              <Button variant={selectedBin === bin.id ? 'secondary' : 'outline'} size="xs" aria-pressed={selectedBin === bin.id} aria-label={`${OR.importHere}: ${bin.name}`} onclick={() => selectedBin = bin.id} disabled={busy}>{OR.importHere}</Button>
              <Button variant={referenceBin === bin.id ? 'secondary' : 'outline'} size="xs" aria-pressed={referenceBin === bin.id} aria-label={`${OR.reference}: ${bin.name}`} onclick={() => { if (referenceBin !== bin.id) setReference(bin.id); }} disabled={busy}>{OR.reference}</Button>
            </div>
          </div>
        {/each}
      </div>
    </Card.Content></Card.Root>
    </section>
    <div class="flex shrink-0 items-center gap-3 rounded-xl border border-dashed {good.length ? 'flex-wrap px-4 py-3' : 'flex-col px-4 py-7 text-center'} {over ? 'border-primary bg-primary/10' : ''}" role="group">
      <span class="bg-muted text-foreground flex size-8 shrink-0 items-center justify-center rounded-lg"><VideoIcon class="size-4" /></span>
      <div class="flex min-w-0 flex-col gap-1 {good.length ? 'flex-[1_1_260px]' : 'items-center'}">
        <strong class="font-medium">{OR.dropTitle}</strong>
        <span class="text-muted-foreground text-xs">{OR.dropHint} · {OR.importingTo}: {selectedBin === '__auto' ? OR.autoImport : bins.find(b => b.id === selectedBin)?.name}</span>
      </div>
      <div class="flex gap-2">
        <Button variant="outline" onclick={pickFolder} disabled={busy}>{OR.pickFolder}</Button>
        <Button variant="outline" onclick={pickFiles} disabled={busy}>{OR.pickFiles}</Button>
      </div>
    </div>

    {#if busy}
      <Card.Root size="sm" class="ring-primary shrink-0" role="status"><Card.Content class="flex items-center gap-3">
        <div class="grid min-w-0 flex-1 gap-1.5">
          <strong class="font-medium">{status}</strong>
          <Progress value={pct} />
        </div>
        <span class="text-muted-foreground min-w-9 text-right text-xs tabular-nums">{pct}%</span>
        <Button variant="outline" size="sm" onclick={cancelJob}>{OR.cancel}</Button>
      </Card.Content></Card.Root>
    {/if}

    {#if incompatible && !busy}
      <Alert.Root variant="destructive" role="alert"><Alert.Description>{OR.oldMatcher}</Alert.Description></Alert.Root>
    {:else if syncFailed && waitingSync && !busy}
      <Alert.Root role="alert"><Alert.Description class="flex items-center gap-2">{OR.syncFailed} <Button variant="link" size="sm" class="h-auto px-0" onclick={syncMissing}>{OR.resync}</Button></Alert.Description></Alert.Root>
    {/if}

    {#if good.length}
      <div class="flex flex-wrap items-center gap-3">
        <span class="text-muted-foreground text-xs">{OR.summary(n.main, tls.secondary.items.length, n.broll, tls.unmatched.items.length)}</span>
        <span class="flex-1"></span>
        <Button variant="outline" size="sm" onclick={syncMissing} disabled={busy || !canSync}>{OR.syncNow}</Button>
        <Button variant="link" size="sm" class="h-auto px-0" onclick={() => retry()} disabled={busy || !canRetry}>{OR.retryAll}</Button>
        <Button variant="link" size="sm" class="h-auto px-0" title={OR.reportTip} onclick={copyReport}>{OR.report}</Button>
        <Button variant="link" size="sm" class="h-auto px-0" onclick={reset} disabled={busy}>{OR.clear}</Button>
      </div>

      {#if good.length > 1 && !good.some(c => c.role === 'secondary')}<p class="text-muted-foreground text-xs">{OR.needSecondary}</p>{/if}
      {#if n.secondary && !good.some(c => c.role === 'main' && c.audio)}<p class="text-destructive text-xs" role="alert">{OR.needSound}</p>{/if}
      {#if overlaps.length}<p class="text-destructive text-xs" role="alert">{OR.overlapWarning}</p>{/if}
      <section aria-label={OR.preview}>
      <Card.Root size="sm" class="shrink-0"><Card.Content class="flex flex-col gap-2.5">
        <strong class="font-medium">{OR.preview}</strong><span class="text-muted-foreground text-xs">{OR.previewHint}</span>
        {#each bins as bin (bin.id)}
          {@const items = [...tls.main.items, ...tls.secondary.items].filter(it => it.clip.binId === bin.id)}
          <div class="flex items-center gap-2"><span class="w-[110px] shrink-0 truncate text-xs" title={bin.name}>{bin.name}</span><div class="track" aria-label={`${bin.name}: ${items.length} clips`}>
            {#each items as it (it.clip.id)}<span class="segment" class:adjusted={!!it.clip.frameAdjustment} style={`left:${Math.max(0, it.at / previewLength * 100)}%;width:${Math.max(0.5, it.clip.duration / previewLength * 100)}%`} title={`${it.clip.name} · ${O.clock(it.at)} · ${syncText(it.clip) || OR.reference}`}></span>{/each}
          </div></div>
        {/each}
      </Card.Content></Card.Root>
      </section>
      {#each groups as g (g.role)}
        <section class="flex flex-col gap-1.5" aria-label={g.label}>
          <div class="flex flex-wrap items-baseline gap-2.5 pt-1.5">
            <strong class="font-medium">{g.label}</strong>
            <span class="text-muted-foreground text-xs">{g.hint}</span>
            <span class="flex-1"></span>
            <span class="text-muted-foreground text-xs">{OR.count(g.tl.items.length)}{g.tl.length ? ` · ${O.clock(g.tl.length)}` : ''}</span>
          </div>
          {#each g.tl.items as it (it.clip.id)}
            {@const c = it.clip}
            <Card.Root size="sm" class="shrink-0 py-0"><Card.Content class="flex flex-wrap items-center gap-2.5 py-2">
              <div class="grid min-w-32 flex-1 gap-0.5">
                <strong class="truncate font-medium" title={c.path}>{c.name}</strong>
                <span class="text-muted-foreground truncate text-xs">{O.clock(c.duration)} · {c.width}×{c.height} · {Math.round(c.fps * 100) / 100} fps · {when(c.start)}{c.startSource === 'file' ? ' *' : ''}{g.role === 'broll' || it.at === null ? '' : ` · @ ${O.clock(it.at)}`}</span>
              </div>
              {#if orderWarnings.has(c.id)}<span class="text-destructive text-xs">{OR.orderWarning}</span>{/if}
              {#if syncText(c)}<Badge variant={c.sync?.method === 'audio' ? 'secondary' : 'outline'}>{syncText(c)}</Badge>{/if}
              <NativeSelect.Root size="sm" class="max-w-[180px]" aria-label={OR.moveCamera} title={OR.moveCamera} value={c.binId} onchange={(e) => assignBin(c, e.currentTarget.value)} disabled={busy}>
                {#each bins as bin}<NativeSelect.Option value={bin.id}>{bin.name}</NativeSelect.Option>{/each}
              </NativeSelect.Root>
              <div class="flex items-center gap-1.5"><Checkbox id="br-{c.id}" checked={c.role === 'broll'} onCheckedChange={(v) => setBroll(c, v === true)} disabled={busy} /><Label for="br-{c.id}" class="text-xs font-normal">B-roll</Label></div>
              {#if c.role === 'secondary'}
                <div class="flex items-center gap-1.5">{#if it.at !== null}<Button variant="outline" size="xs" title={OR.backFrame} aria-label={`${OR.backFrame}: ${c.name}`} onclick={() => adjust(c, -1)} disabled={busy}>−1f</Button><Button variant="outline" size="xs" title={OR.forwardFrame} aria-label={`${OR.forwardFrame}: ${c.name}`} onclick={() => adjust(c, 1)} disabled={busy}>+1f</Button>{/if}<Button variant="link" size="sm" class="h-auto px-0" onclick={() => retry([c.id])} disabled={busy || !canRetry || !c.audio}>{OR.retryOne}</Button></div>
              {/if}
              <Button variant="ghost" size="icon-sm" aria-label={OR.remove} title={OR.remove} onclick={() => remove(c.id)} disabled={busy}><XIcon /></Button>
            </Card.Content></Card.Root>
          {:else}
            <p class="text-muted-foreground px-0.5 text-xs">{OR.empty}</p>
          {/each}
        </section>
      {/each}

      {#if broken.length}
        <p class="text-destructive text-xs">{OR.unreadable(broken.length)} {broken.slice(0, 3).map((c) => basename(c.path)).join(', ')}{broken.length > 3 ? '…' : ''}</p>
      {/if}

      <p class="text-muted-foreground text-xs">{OR.notice}</p>
      <div class="flex justify-end pt-1">
        <Button title={OR.exportTip} onclick={exportAll} disabled={busy || !good.length}>{OR.export}</Button>
      </div>
    {:else if !busy}
      <p class="text-muted-foreground text-sm">{OR.explain}</p>
    {/if}
    </div>
  </div>
</div>

<style>
  .track { position: relative; flex: 1; height: 20px; background: var(--muted); border-radius: 4px; overflow: hidden; }
  .segment { position: absolute; top: 3px; height: 14px; background: var(--primary); border-radius: 3px; box-shadow: inset 0 0 0 1px var(--background); }
  .segment.adjusted { background: #4984dc; }
</style>
