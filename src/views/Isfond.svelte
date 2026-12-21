<script>
  // Isfond (Studio → Isfond): drop photos → a transparent PNG with the subject cut out and the dust kept
  // (sidecar/cutout.py: ISNet for the subject, a colour pass against the measured backdrop for the specks).
  // The screen shows a small preview that follows the Trab (dust) slider; Issejvja writes the full-size file as a
  // NEW PNG next to the original. One job at a time; the pure rules (names, list) are in views/isfond/isfond.js.
  import { onMount, untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { Spinner } from '$lib/components/ui/spinner/index.js';
  import DropZone from '../components/DropZone.svelte';
  import XIcon from '@lucide/svelte/icons/x';
  import CameraIcon from '@lucide/svelte/icons/camera';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import { app, toast, ls } from '../lib/app.svelte.js';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import { invoke, listen, openDialog, onDragDrop, fileSrc, notify, allowFolder } from '../lib/tauri.js';
  import { ISF, friendlyError } from '../strings.js';
  import * as Q from './isfond/isfond.js';
  import { matteOk, caps, refreshCapabilities } from '../lib/capabilities.svelte.js';

  let { active } = $props();
  const uuid = () => crypto.randomUUID();

  let list = $state([]);
  let selected = $state(null);
  let dust = $state(Q.clampDust(ls.get('banditur_isfond_dust', Q.DEFAULT_DUST)));
  let back = $state(['checker', 'white', 'black', 'blue'].includes(ls.get('banditur_isfond_back', '')) ? ls.get('banditur_isfond_back', '') : 'checker');
  let over = $state(false);
  let saving = $state(false);
  let previewing = $state(false);
  let previewStatus = $state('');
  let previewError = $state('');
  let notice = $state('');
  let stopRequested = false;

  const item = $derived(list.find((q) => q.id === selected) ?? null);
  const c = $derived(Q.counts(list));
  const toSave = $derived(list.filter(Q.needsSave).length);
  const hasEnded = $derived(c.done + c.error + c.cancelled > 0);
  const shown = $derived(item?.preview ? fileSrc(item.preview.path) : '');
  const stale = $derived(!!item && !Q.previewIsCurrent(item, dust));

  // ── one job at a time: the engine's events go to whoever started the running job ──
  let cur = null;     // { id, onEvent, resolve }
  const busy = () => cur !== null;
  function runJob(job, onEvent) {
    return new Promise((resolve) => {
      const id = uuid();
      cur = { id, onEvent, resolve };
      invoke('cutout_run', { job, requestId: id }).catch((e) => {
        if (cur?.id === id) { cur = null; resolve({ type: 'error', message: messageOf(e?.message || e) }); }
      });
    });
  }
  const messageOf = (m) => (/--cutout/.test(String(m || '')) ? ISF.engineOld : friendlyError(String(m || '')));
  onMount(() => {
    const un = listen('cutout-update', (e) => {
      const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
      if (!cur || d.id !== cur.id) return;
      cur.onEvent?.(d);
      if (d.type === 'done' || d.type === 'error' || d.type === 'cancelled') {
        const r = cur; cur = null;
        r.resolve(d.type === 'error' ? { ...d, message: messageOf(d.message) } : d);
      }
    });
    return () => { un.then((f) => f()); };
  });

  // ── adding photos ────────────────────────────────────────────────────────
  function add(paths) {
    const r = Q.addFiles(list, paths, uuid);
    list = r.list;
    if (r.rejected.length) toast(ISF.unsupported(r.rejected), 'warn');
    if (!selected && list.length) select(list[0].id);
    else if (r.added) pump();
  }
  async function pick() {
    const p = await openDialog({ multiple: true, filters: [{ name: 'Ritratti (Isfond)', extensions: Q.EXT }] });
    if (p) add(Array.isArray(p) ? p : [p]);
  }
  onMount(() => onDragDrop((p) => {
    if (!active) return;
    if (p.type === 'enter' || p.type === 'over') over = true;
    else if (p.type === 'leave') over = false;
    else if (p.type === 'drop') { over = false; if (p.paths?.length) add(p.paths); }
  }));

  // ── the preview: small, follows the slider; the latest request wins ──────────
  let want = false;
  let pumping = false;
  let debounce = null;
  function select(id) { selected = id; notice = ''; previewError = ''; pump(); }
  function setDust(v) {
    dust = Q.clampDust(v);
    ls.set('banditur_isfond_dust', String(dust));
    clearTimeout(debounce);
    debounce = setTimeout(pump, 320);
  }
  function setBack(b) { back = b; ls.set('banditur_isfond_back', b); }

  async function pump() {
    want = true;
    if (pumping) return;
    pumping = true;
    try {
      while (want) {
        want = false;
        // a save in progress owns the engine; it asks for a preview again when it ends
        if (saving) break;
        const it = list.find((q) => q.id === selected);
        if (!it || Q.previewIsCurrent(it, dust)) continue;
        const amount = dust;
        previewing = true; previewError = ''; previewStatus = ISF.previewing;
        const r = await runJob({ path: it.path, dust: Q.dustFraction(amount) }, (d) => { if (d.type === 'status') previewStatus = d.message; });
        previewing = false;
        const now = list.find((q) => q.id === it.id);
        if (!now) continue;
        if (r.type === 'done') {
          await allowFolder(r.path);
          now.preview = { path: r.path, dust: amount, subjectOnly: !r.dust };
          if (now.id === selected) notice = amount > 0 && !r.dust ? ISF.noBackdrop : amount === 0 ? ISF.subjectOnly : '';
        } else if (r.type === 'error' && now.id === selected) previewError = `${ISF.previewFailed}: ${r.message}`;
      }
    } finally { pumping = false; previewing = false; }
    if (want) pump();
  }
  $effect(() => { if (active && selected) untrack(pump); });

  // ── saving: the full-size file, a new PNG next to the original ───────────────
  async function saveOne(it) {
    const taskId = uuid();
    it.state = 'run'; it.pct = 0; it.status = ISF.working; it.error = undefined;
    updateStudioJob(taskId, { kind: 'isfond', name: ISF.jobName(Q.stemOf(it.path)), state: 'running', path: it.path });
    let r;
    try {
      const output = await Q.freeOutput(it.path, (paths) => invoke('awdjo_taken', { paths }));
      r = await runJob({ path: it.path, output, dust: Q.dustFraction(dust) }, (d) => {
        if (d.type === 'status') it.status = d.message;
        else if (d.type === 'progress') it.pct = Math.max(it.pct, Math.round(d.value));
      });
      if (r.type === 'done') { it.state = 'done'; it.pct = 100; it.output = r.path; it.status = ''; it.subjectOnly = !r.dust; }
      else if (r.type === 'cancelled') { it.state = 'cancelled'; it.status = ISF.cancelled; stopRequested = true; }
      else { it.state = 'error'; it.error = r.message; }
    } catch (e) {
      r = { type: 'error' };
      it.state = 'error';
      it.error = e?.message === 'too-many' ? ISF.tooMany : messageOf(e?.message || e);
    }
    updateStudioJob(taskId, { state: r.type === 'done' ? 'done' : r.type === 'cancelled' ? 'cancelled' : 'failed', ...(it.error ? { error: it.error } : {}) });
    return r.type;
  }
  async function saveItems(items) {
    if (saving || !items.length) return;
    clearTimeout(debounce);
    saving = true; stopRequested = false; app.busy.export = true;
    // the preview may be running: wait for it (it is short) so the engine is free
    while (busy()) await new Promise((res) => setTimeout(res, 60));
    let ok = 0, bad = 0;
    try {
      for (const it of items) {
        if (stopRequested) break;
        const r = await saveOne(it);
        if (r === 'done') ok++; else if (r === 'error') bad++;
      }
    } finally { saving = false; app.busy.export = false; }
    if (ok || bad) {
      toast(bad ? `${ISF.allDone(ok)} ${ISF.someFailed(bad)}` : ISF.allDone(ok), bad ? 'warn' : 'ok');
      notify(ISF.title, bad ? ISF.someFailed(bad) : ISF.allDone(ok));
    }
    pump();
  }
  const saveSelected = () => item && saveItems([item]);
  const saveAll = () => saveItems(list.filter(Q.needsSave));
  async function cancelJob() {
    stopRequested = true;
    try { await invoke('cancel_cutout'); } catch (e) { toast(String(e), 'error'); }
  }
  function remove(id) {
    const next = Q.afterRemoval(list, id, selected);
    list = Q.removeItem(list, id);
    if (next !== selected) select(next);
  }
  const clearEnded = () => { list = list.filter((q) => q.state === 'wait' || q.state === 'run'); if (!list.some((q) => q.id === selected)) select(list[0]?.id ?? null); };
  const reveal = (path) => invoke('reveal_in_finder', { path }).catch((e) => toast(String(e), 'error'));
</script>

<div class="bg-background text-foreground flex min-h-0 flex-1 flex-col" data-sc>
  {#if !matteOk()}
    <Empty.Root role="status">
      <Empty.Header>
        <Empty.Media variant="icon"><CameraIcon /></Empty.Media>
        <Empty.Title>{ISF.unavailable}</Empty.Title>
        <Empty.Description>{ISF.unavailableHint}</Empty.Description>
      </Empty.Header>
      <Empty.Content>
        {#if caps.value?.detail}<code class="text-muted-foreground max-w-[560px] text-xs break-words select-text">{caps.value.detail}</code>{/if}
        <Button variant="outline" size="sm" onclick={refreshCapabilities}>{ISF.askAgain}</Button>
      </Empty.Content>
    </Empty.Root>
  {:else}
  <div class="flex flex-1 flex-col items-center gap-4 overflow-y-auto p-6">
    <div class="flex w-full max-w-[860px] flex-col gap-4">
      <h1 class="text-xl font-semibold tracking-tight">Isfond</h1>
    {#if !list.length}
      <DropZone icon={CameraIcon} title={ISF.dropTitle} hint={ISF.dropHint} {over} class="min-h-56" onclick={pick} />
      <p class="text-muted-foreground text-sm">{ISF.explain}</p>
      <p class="text-muted-foreground text-sm">{ISF.firstTime}</p>
    {:else}
      <div class="flex flex-wrap items-center gap-4">
        <div class="flex items-center gap-3 text-sm" title={ISF.dustTip}>
          <span>{ISF.dust}</span>
          <Slider type="single" class="w-56" min={0} max={100} step={1} value={dust} onValueChange={(v) => setDust(v)} aria-label={ISF.dust} />
          <span class="w-10 text-right tabular-nums">{dust}%</span>
        </div>
        <span class="flex-1"></span>
        <div class="flex items-center gap-2" role="group" aria-label={ISF.showOn}>
          <span class="text-muted-foreground text-sm">{ISF.showOn}</span>
          {#each ['checker', 'white', 'black', 'blue'] as b (b)}
            <button type="button" class="swatch {b}" class:on={back === b} title={ISF.backs[b]} aria-label={ISF.backs[b]} aria-pressed={back === b} onclick={() => setBack(b)}></button>
          {/each}
        </div>
        <Button variant="outline" size="icon-sm" aria-label={ISF.dropTitle} title={ISF.dropTitle} onclick={pick}><PlusIcon /></Button>
      </div>

      <div class="stage {back}" class:stale>
        {#if shown}
          <img src={shown} alt={item?.name ?? ''} draggable="false" />
        {:else if !previewing && !previewError}
          <span class="text-muted-foreground text-sm">{ISF.noPreview}</span>
        {/if}
        {#if previewing}
          <div class="bg-background absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs" role="status"><Spinner />{previewStatus}</div>
        {/if}
      </div>
      {#if previewError}<p class="text-destructive text-sm">{previewError}</p>{/if}
      {#if notice && !previewing}<p class="text-muted-foreground text-sm">{notice}</p>{/if}

      <section class="flex flex-col gap-2" aria-label={ISF.queue}>
        <div class="flex items-center gap-3">
          <span class="text-sm font-medium">{ISF.queue}</span>
          <span class="flex-1"></span>
          {#if hasEnded && !saving}<Button variant="link" size="sm" class="h-auto px-0" onclick={clearEnded}>{ISF.clear}</Button>{/if}
        </div>
        {#each list as it (it.id)}
          <Card.Root size="sm" class="shrink-0 py-0 {it.id === selected || it.state === 'run' ? 'ring-primary' : it.state === 'error' ? 'ring-destructive/50' : ''}">
            <Card.Content class="flex items-center gap-3 p-2">
              <button class="hover:bg-accent flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg p-1.5 text-left" type="button" onclick={() => select(it.id)} aria-pressed={it.id === selected}>
                <CameraIcon class="text-muted-foreground size-4 shrink-0" />
                <span class="grid min-w-0 flex-1 gap-1">
                  <strong class="truncate font-medium" title={it.path}>{it.name}</strong>
                  {#if it.state === 'run'}
                    <span class="text-muted-foreground text-xs">{it.status}</span>
                    <Progress value={it.pct} />
                  {:else if it.state === 'done'}
                    <span class="text-muted-foreground truncate text-xs" title={ISF.outputTip(Q.baseOf(it.output))}>{ISF.saved} · {Q.baseOf(it.output)}</span>
                  {:else if it.state === 'error'}
                    <span class="text-destructive text-xs">{ISF.failed}: {it.error}</span>
                  {:else if it.state === 'cancelled'}
                    <span class="text-muted-foreground text-xs">{ISF.cancelled}</span>
                  {:else}
                    <span class="text-muted-foreground text-xs">{ISF.waiting}</span>
                  {/if}
                </span>
              </button>
              <div class="flex shrink-0 items-center gap-1.5">
                {#if it.state === 'run'}
                  <Button variant="outline" size="sm" onclick={cancelJob}>{ISF.cancel}</Button>
                {:else}
                  {#if it.state === 'done'}<Button variant="outline" size="sm" onclick={() => reveal(it.output)}>{ISF.reveal}</Button>{/if}
                  <Button variant="ghost" size="icon-sm" aria-label={ISF.remove} title={ISF.remove} onclick={() => remove(it.id)}><XIcon /></Button>
                {/if}
              </div>
            </Card.Content>
          </Card.Root>
        {/each}
        <div class="flex justify-end gap-2 pt-1">
          {#if toSave > 1}<Button variant="outline" onclick={saveAll} disabled={saving}>{ISF.saveAll(toSave)}</Button>{/if}
          <Button onclick={saveSelected} disabled={saving || !item || !Q.needsSave(item)}>{ISF.save}</Button>
        </div>
      </section>
    {/if}
    </div>
  </div>
  {/if}
</div>

<style>
  .swatch { width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--border); padding: 0; cursor: pointer; }
  .swatch.on { outline: 2px solid var(--primary); outline-offset: 2px; }
  .checker, .stage.checker { background-color: #fff; background-image: conic-gradient(#d9d9d9 25%, #fff 0 50%, #d9d9d9 0 75%, #fff 0); background-size: 16px 16px; }
  .white, .stage.white { background: #fff; }
  .black, .stage.black { background: #000; }
  .blue, .stage.blue { background: #2255aa; }
  .stage { position: relative; min-height: 340px; height: min(52vh, 520px); flex-shrink: 0; border-radius: var(--radius-xl); border: 1px solid var(--border); display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .stage img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  .stage.stale img { opacity: .55; }
</style>
