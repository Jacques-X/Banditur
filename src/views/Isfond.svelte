<script>
  // Isfond (Studio → Isfond): drop photos → a transparent PNG with the subject cut out and the dust kept
  // (sidecar/cutout.py: ISNet for the subject, a colour pass against the measured backdrop for the specks).
  // The screen shows a small preview that follows the Trab (dust) slider; Issejvja writes the full-size file as a
  // NEW PNG next to the original. One job at a time; the pure rules (names, list) are in views/isfond/isfond.js.
  import { onMount, untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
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

<div class="isf">
  {#if !matteOk()}
    <div class="empty gone" role="status">
      <Icon name="camera" size={36} />
      <strong>{ISF.unavailable}</strong>
      <span class="muted small">{ISF.unavailableHint}</span>
      {#if caps.value?.detail}<code class="small muted why">{caps.value.detail}</code>{/if}
      <button class="btn sm" type="button" onclick={refreshCapabilities}>{ISF.askAgain}</button>
    </div>
  {:else}
  <div class="wrap scroll">
    {#if !list.length}
      <button class="drop" class:over type="button" onclick={pick}>
        <Icon name="camera" size={40} />
        <strong>{ISF.dropTitle}</strong>
        <span class="muted">{ISF.dropHint}</span>
      </button>
      <p class="muted small explain">{ISF.explain}</p>
      <p class="muted small explain">{ISF.firstTime}</p>
    {:else}
      <div class="top">
        <label class="small ctl" title={ISF.dustTip}>{ISF.dust}
          <input type="range" min="0" max="100" step="1" value={dust} oninput={(e) => setDust(+e.currentTarget.value)} aria-label={ISF.dust} />
          <span class="pct">{dust}%</span></label>
        <span class="spacer"></span>
        <div class="backs" role="group" aria-label={ISF.showOn}>
          <span class="small muted">{ISF.showOn}</span>
          {#each ['checker', 'white', 'black', 'blue'] as b (b)}
            <button type="button" class="sw {b}" class:on={back === b} title={ISF.backs[b]} aria-label={ISF.backs[b]} aria-pressed={back === b} onclick={() => setBack(b)}></button>
          {/each}
        </div>
        <button class="btn sm" type="button" onclick={pick}>+</button>
      </div>

      <div class="stage {back}" class:stale>
        {#if shown}
          <img src={shown} alt={item?.name ?? ''} draggable="false" />
        {:else if !previewing && !previewError}
          <span class="muted small">{ISF.noPreview}</span>
        {/if}
        {#if previewing}
          <div class="busy small" role="status"><span class="spin"></span>{previewStatus}</div>
        {/if}
      </div>
      {#if previewError}<p class="small err">{previewError}</p>{/if}
      {#if notice && !previewing}<p class="small muted">{notice}</p>{/if}

      <section class="rows" aria-label={ISF.queue}>
        <div class="lh">
          <span class="label">{ISF.queue}</span>
          <span class="spacer"></span>
          {#if hasEnded && !saving}<button class="link small" type="button" onclick={clearEnded}>{ISF.clear}</button>{/if}
        </div>
        {#each list as it (it.id)}
          <div class="row card" class:sel={it.id === selected} class:run={it.state === 'run'} class:bad={it.state === 'error'}>
            <button class="pick" type="button" onclick={() => select(it.id)} aria-pressed={it.id === selected}>
              <Icon name="camera" size={18} />
              <span class="rt">
                <strong class="truncate" title={it.path}>{it.name}</strong>
                {#if it.state === 'run'}
                  <span class="small muted">{it.status}</span>
                  <span class="progress"><span style="width: {it.pct}%"></span></span>
                {:else if it.state === 'done'}
                  <span class="small ok truncate" title={ISF.outputTip(Q.baseOf(it.output))}>{ISF.saved} · {Q.baseOf(it.output)}</span>
                {:else if it.state === 'error'}
                  <span class="small err">{ISF.failed}: {it.error}</span>
                {:else if it.state === 'cancelled'}
                  <span class="small muted">{ISF.cancelled}</span>
                {:else}
                  <span class="small muted">{ISF.waiting}</span>
                {/if}
              </span>
            </button>
            <div class="acts">
              {#if it.state === 'run'}
                <button class="btn sm" type="button" onclick={cancelJob}>{ISF.cancel}</button>
              {:else if it.state === 'done'}
                <button class="btn sm" type="button" onclick={() => reveal(it.output)}>{ISF.reveal}</button>
                <button class="btn ghost sm" type="button" aria-label={ISF.remove} title={ISF.remove} onclick={() => remove(it.id)}>✕</button>
              {:else}
                <button class="btn ghost sm" type="button" aria-label={ISF.remove} title={ISF.remove} onclick={() => remove(it.id)}>✕</button>
              {/if}
            </div>
          </div>
        {/each}
        <div class="go">
          {#if toSave > 1}<button class="btn" type="button" onclick={saveAll} disabled={saving}>{ISF.saveAll(toSave)}</button>{/if}
          <button class="btn primary" type="button" onclick={saveSelected} disabled={saving || !item || !Q.needsSave(item)}>{ISF.save}</button>
        </div>
      </section>
    {/if}
  </div>
  {/if}
</div>

<style>
  .gone { flex: 1; }
  .gone :global(svg) { color: var(--lg-muted); }
  .why { max-width: 560px; text-align: center; word-break: break-word; user-select: text; }
  .isf { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .wrap { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 32px 40px 28px; overflow-y: auto; }
  .wrap > * { width: min(860px, 100%); }
  .drop {
    border-radius: 16px; border: 1.5px dashed var(--line-strong); background: var(--bg-sunken); flex-shrink: 0; min-height: 220px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--fg);
  }
  .drop :global(svg) { color: var(--accent-fg); margin-bottom: 6px; }
  .drop strong { font-size: 15px; }
  .drop:hover, .drop.over { border-color: var(--lg-accent); background: var(--accent-soft); }
  .explain { margin: 0; }
  .top { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .ctl { display: inline-flex; align-items: center; gap: 8px; }
  .ctl input[type='range'] { width: 220px; }
  .pct { min-width: 4ch; text-align: right; }
  .backs { display: inline-flex; align-items: center; gap: 6px; }
  .sw { width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--line-strong); padding: 0; }
  .sw.on { outline: 2px solid var(--lg-accent); outline-offset: 2px; }
  .checker, .stage.checker { background-color: #fff; background-image: conic-gradient(#d9d9d9 25%, #fff 0 50%, #d9d9d9 0 75%, #fff 0); background-size: 16px 16px; }
  .white, .stage.white { background: #fff; }
  .black, .stage.black { background: #000; }
  .blue, .stage.blue { background: #2255aa; }
  .stage { position: relative; min-height: 340px; height: min(52vh, 520px); border-radius: 12px; border: 1px solid var(--line); display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .stage img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  .stage.stale img { opacity: .55; }
  .busy { position: absolute; left: 12px; bottom: 12px; display: inline-flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line); color: var(--fg); }
  .spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--line-strong); border-top-color: var(--lg-accent); animation: isf-spin .8s linear infinite; }
  @keyframes isf-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  .err { color: var(--danger-fg); margin: 0; }
  .ok { color: var(--ok-fg); }
  .rows { display: flex; flex-direction: column; gap: 8px; }
  .lh { display: flex; align-items: baseline; gap: 12px; }
  .row { display: flex; align-items: center; gap: 12px; padding: 6px 12px 6px 6px; }
  .row.sel { border-color: var(--lg-accent); }
  .row.run { border-color: var(--lg-accent); }
  .row.bad { border-color: var(--danger-line); }
  .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; text-align: left; background: none; border: 0; padding: 6px; color: inherit; cursor: pointer; }
  .pick :global(svg) { color: var(--accent-fg); flex-shrink: 0; }
  .rt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .acts { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .go { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
</style>
