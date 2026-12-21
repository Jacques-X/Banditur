<script>
  // Awdjo (Video → Awdjo): drop videos → each gets a NEW file next to the original with the speech cleaned by
  // NVIDIA RE-USE (sidecar/awdjo.py, on the GPU through MLX). The picture is copied untouched; the original is
  // never changed. One file at a time; the pure rules (names, formats, queue) are in views/awdjo/awdjo.js.
  import { onMount } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { Spinner } from '$lib/components/ui/spinner/index.js';
  import DropZone from '../components/DropZone.svelte';
  import XIcon from '@lucide/svelte/icons/x';
  import VideoIcon from '@lucide/svelte/icons/video';
  import { app, toast, ls } from '../lib/app.svelte.js';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import { invoke, listen, openDialog, onDragDrop, fileSrc, notify, allowFolder } from '../lib/tauri.js';
  import { AW, friendlyError } from '../strings.js';
  import { awdjoModel, refreshAwdjoModel, downloadAwdjoModel, mb } from '../lib/models.svelte.js';
  import * as Q from './awdjo/awdjo.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';

  let { active } = $props();
  const uuid = () => crypto.randomUUID();

  let queue = $state([]);
  let strength = $state(Q.clampStrength(ls.get('banditur_awdjo_strength', Q.DEFAULT_STRENGTH)));
  let running = $state(false);
  let over = $state(false);
  let reqId = null;
  let current = null;
  let finishRun = null;
  let stopRequested = false;

  const c = $derived(Q.counts(queue));
  const waiting = $derived(c.wait);
  // The model is missing: step 1 (download) comes first and the drop zone waits for it.
  const needsModel = $derived(awdjoModel.known && !awdjoModel.installed);
  const total = $derived(Q.overallPct(queue));
  const hasEnded = $derived(c.done + c.error + c.cancelled > 0);
  const fmt = (path) => Q.soundFormat(Q.outputExt(path)).label;
  const outExt = (path) => Q.outputExt(path).toUpperCase();

  onMount(() => { refreshAwdjoModel(); });

  // ── adding files ─────────────────────────────────────────────────────────
  function add(paths) {
    const r = Q.addFiles(queue, paths, uuid);
    queue = r.queue;
    if (r.rejected.length) toast(AW.unsupported(r.rejected), 'warn');
  }
  async function pick() {
    const p = await openDialog({ multiple: true, filters: [{ name: 'Video / Awdjo', extensions: Q.PICK_EXT }] });
    if (p) add(Array.isArray(p) ? p : [p]);
  }
  onMount(() => onDragDrop((p) => {
    if (!active) return;
    if (p.type === 'enter' || p.type === 'over') over = true;
    else if (p.type === 'leave') over = false;
    else if (p.type === 'drop') { over = false; if (p.paths?.length) add(p.paths); }
  }));

  // ── the model ────────────────────────────────────────────────────────────
  async function getModel() {
    const ok = await downloadAwdjoModel();
    if (ok) toast(AW.modelDone, 'ok');
    else if (awdjoModel.error) toast(`${AW.modelFailed} ${awdjoModel.error}`, 'error');
  }

  // ── running the queue ────────────────────────────────────────────────────
  function setStrength(v) { strength = Q.clampStrength(v); ls.set('banditur_awdjo_strength', String(strength)); }

  const messageOf = (m) => {
    const text = String(m || '');
    if (/--awdjo/.test(text)) return AW.engineOld;
    return friendlyError(text);
  };

  async function runQueue() {
    if (running) return;
    if (!awdjoModel.installed) { toast(AW.needModel, 'warn'); return; }
    stopCompare();
    running = true; stopRequested = false; app.busy.export = true;
    let ok = 0, bad = 0;
    try {
      for (let it; !stopRequested && (it = Q.nextWaiting(queue)); ) {
        const r = await runOne(it);
        if (r === 'done') ok++; else if (r === 'error') bad++;
      }
    } finally { running = false; app.busy.export = false; }
    if (ok || bad) {
      toast(bad ? `${AW.allDone(ok)} ${AW.someFailed(bad)}` : AW.allDone(ok), bad ? 'warn' : 'ok');
      notify(AW.title, bad ? AW.someFailed(bad) : AW.allDone(ok));
    }
  }

  async function runOne(it) {
    const taskId = uuid();
    it.state = 'run'; it.pct = 0; it.status = AW.running; it.error = undefined;
    updateStudioJob(taskId, { kind: 'awdjo', name: AW.jobName(Q.stemOf(it.path)), state: 'running', path: it.path });
    reqId = uuid(); current = it;
    const ended = new Promise((res) => { finishRun = res; });
    try {
      it.output = await Q.freeOutput(it.path, (paths) => invoke('awdjo_taken', { paths }));
      await invoke('awdjo_run', { job: { path: it.path, output: it.output, strength: Q.strengthFraction(strength) }, requestId: reqId });
    } catch (e) {
      it.output = undefined;
      it.state = 'error';
      it.error = e?.message === 'too-many' ? AW.tooMany : messageOf(e?.message || e);
      finishRun?.('error');
    }
    const result = await ended;
    updateStudioJob(taskId, { state: result === 'done' ? 'done' : result === 'cancelled' ? 'cancelled' : 'failed', ...(it.error ? { error: it.error } : {}) });
    current = null; reqId = null; finishRun = null;
    return result;
  }

  onMount(() => {
    const un = listen('awdjo-update', (e) => {
      const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
      const it = current;
      if (!it || !reqId || d.id !== reqId) return;
      if (d.type === 'status') it.status = d.message;
      else if (d.type === 'progress') it.pct = Math.max(it.pct, Math.round(d.value));
      else if (d.type === 'done') { it.state = 'done'; it.pct = 100; it.output = d.path || it.output; it.seconds = d.seconds; it.status = ''; finishRun?.('done'); }
      else if (d.type === 'error') { it.state = 'error'; it.error = messageOf(d.message); it.output = undefined; finishRun?.('error'); }
      else if (d.type === 'cancelled') { it.state = 'cancelled'; it.output = undefined; it.status = AW.cancelled; stopRequested = true; finishRun?.('cancelled'); }
    });
    return () => { un.then((f) => f()); };
  });

  async function cancelJob() {
    stopRequested = true;
    try { await invoke('cancel_awdjo'); } catch (e) { toast(String(e), 'error'); }
  }
  const remove = (id) => { queue = Q.removeItem(queue, id); };
  const clearEnded = () => { stopCompare(); queue = Q.clearFinished(queue); };
  const retry = () => { queue = Q.retryFailed(queue); };
  const reveal = (path) => invoke('reveal_in_finder', { path }).catch((e) => toast(String(e), 'error'));

  // ── before / after: 6 s of the original, then 6 s of the clean file, from the middle of the clip ──
  let cmp = $state(null);                     // { id, side: 'before' | 'after' }
  let audioEl = null;
  let cmpToken = 0;
  let cancelMetadata = null;
  function stopCompare() { cmpToken++; cancelMetadata?.(); if (audioEl) { audioEl.pause(); audioEl = null; } cmp = null; }
  $effect(() => { if (!active) stopCompare(); });
  async function playSide(token, id, side, path, start) {
    await allowFolder(path);
    if (token !== cmpToken || !active) return null;
    const a = new Audio(fileSrc(path));
    audioEl = a;
    cmp = { id, side };
    const loaded = await new Promise((res, rej) => {
      const finish = (ok) => { a.onloadedmetadata = null; a.onerror = null; cancelMetadata = null; res(ok); };
      cancelMetadata = () => finish(false);
      a.onloadedmetadata = () => finish(true);
      a.onerror = () => { cancelMetadata = null; rej(new Error('audio')); };
    });
    if (!loaded || token !== cmpToken) return null;
    const from = start ?? Math.max(0, (a.duration || 0) / 2 - 3);
    a.currentTime = from;
    await a.play();
    if (token !== cmpToken || !active) { a.pause(); return null; }
    await new Promise((res) => { const h = setTimeout(res, 6000); a.onended = () => { clearTimeout(h); res(); }; a.onpause = () => { clearTimeout(h); res(); }; });
    a.pause();
    return from;
  }
  async function compare(it) {
    if (cmp?.id === it.id) { stopCompare(); return; }
    stopCompare();
    const token = cmpToken;
    try {
      const from = await playSide(token, it.id, 'before', it.path, null);
      if (from == null || token !== cmpToken) return;
      await playSide(token, it.id, 'after', it.output, from);
    } catch { if (token === cmpToken) toast(AW.compareFailed, 'warn'); }
    if (token === cmpToken) stopCompare();
  }
</script>

<div class="bg-background text-foreground flex min-h-0 flex-1 flex-col" data-sc>
  {#if !awdjoOk()}
    <Empty.Root role="status">
      <Empty.Header>
        <Empty.Media variant="icon"><VideoIcon /></Empty.Media>
        <Empty.Title>{AW.unavailable}</Empty.Title>
        <Empty.Description>{AW.unavailableHint}</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {:else}
  <div class="flex flex-1 flex-col items-center gap-4 overflow-y-auto p-6">
    <div class="flex w-full max-w-[720px] flex-col gap-4">
      <h1 class="text-xl font-semibold tracking-tight">Awdjo</h1>
    {#if needsModel}
      <Card.Root size="sm" class="shrink-0" role="status">
        <Card.Content class="flex items-center justify-between gap-4">
          <div class="grid min-w-0 flex-1 gap-1.5">
            <strong class="font-medium">{AW.step1}</strong>
            <span class="text-muted-foreground text-xs">{awdjoModel.downloading ? AW.modelDownloading : AW.modelNeed}</span>
            {#if awdjoModel.downloading}<Progress value={awdjoModel.pct} />{/if}
            {#if awdjoModel.error}<span class="text-destructive text-xs">{awdjoModel.error}</span>{/if}
          </div>
          <Button onclick={getModel} disabled={awdjoModel.downloading}>{awdjoModel.downloading ? `${awdjoModel.pct}%` : AW.modelDownload}</Button>
        </Card.Content>
      </Card.Root>
    {/if}

    <DropZone icon={VideoIcon} title={needsModel ? AW.step2 : AW.dropTitle} hint={AW.dropHint} {over} disabled={needsModel} onclick={pick} />

    <div class="flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-3 text-sm" title={AW.strengthTip}>
        <span>{AW.strength}</span>
        <Slider type="single" class="w-48" min={0} max={100} step={1} value={strength} onValueChange={(v) => setStrength(v)} disabled={running} aria-label={AW.strength} />
        <span class="w-10 text-right tabular-nums">{strength}%</span>
      </div>
      <span class="flex-1"></span>
      {#if awdjoModel.installed}
        <span class="text-muted-foreground text-xs">{AW.modelReady} ({mb(awdjoModel.bytes)})</span>
      {/if}
    </div>

    {#if queue.length}
      <section class="flex flex-col gap-2" aria-label={AW.queue}>
        <div class="flex items-center gap-3">
          <span class="text-sm font-medium">{AW.queue}</span>
          <span class="flex-1"></span>
          {#if c.error + c.cancelled > 0 && !running}<Button variant="link" size="sm" class="h-auto px-0" onclick={retry}>{AW.retry}</Button>{/if}
          {#if hasEnded && !running}<Button variant="link" size="sm" class="h-auto px-0" onclick={clearEnded}>{AW.clear}</Button>{/if}
        </div>
        {#each queue as it (it.id)}
          <Card.Root size="sm" class="shrink-0 {it.state === 'run' ? 'ring-primary' : it.state === 'error' ? 'ring-destructive/50' : ''}">
            <Card.Content class="flex items-center gap-3">
              <VideoIcon class="text-muted-foreground size-4 shrink-0" />
              <div class="grid min-w-0 flex-1 gap-1">
                <strong class="truncate font-medium" title={it.path}>{it.name}</strong>
                {#if it.state === 'wait'}
                  <span class="text-muted-foreground text-xs">{AW.waiting} · {outExt(it.path)} · {fmt(it.path)}</span>
                {:else if it.state === 'run'}
                  <span class="text-muted-foreground text-xs">{it.status}</span>
                  <Progress value={it.pct} />
                {:else if it.state === 'done'}
                  <span class="text-muted-foreground truncate text-xs" title={AW.outputTip(Q.baseOf(it.output), fmt(it.path))}>{AW.done} · {Q.baseOf(it.output)}{it.seconds ? ` · ${AW.seconds(it.seconds)}` : ''}</span>
                {:else if it.state === 'error'}
                  <span class="text-destructive text-xs">{AW.failed}: {it.error}</span>
                {:else}
                  <span class="text-muted-foreground text-xs">{AW.cancelled}</span>
                {/if}
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                {#if it.state === 'run'}
                  <span class="text-muted-foreground min-w-9 text-right text-xs tabular-nums">{it.pct}%</span>
                  <Button variant="outline" size="sm" onclick={cancelJob}>{AW.cancel}</Button>
                {:else}
                  {#if it.state === 'done'}
                    <Button variant="outline" size="sm" onclick={() => compare(it)} disabled={running}>{cmp?.id === it.id ? `${cmp.side === 'before' ? AW.compareBefore : AW.compareAfter} ${AW.compareStop}` : AW.compare}</Button>
                    <Button variant="outline" size="sm" onclick={() => reveal(it.output)}>{AW.reveal}</Button>
                  {/if}
                  <Button variant="ghost" size="icon-sm" aria-label={AW.remove} title={AW.remove} onclick={() => remove(it.id)}><XIcon /></Button>
                {/if}
              </div>
            </Card.Content>
          </Card.Root>
        {/each}
        {#if running && queue.length > 1}
          <Progress value={total} aria-label="{total}%" />
        {/if}
        <div class="flex justify-end pt-1">
          <Button onclick={runQueue} disabled={running || !waiting || !awdjoModel.installed}>{waiting ? AW.startN(waiting) : AW.start}</Button>
        </div>
      </section>
    {:else}
      <p class="text-muted-foreground text-sm">{AW.explain}</p>
    {/if}
    </div>
  </div>
  {/if}
</div>
