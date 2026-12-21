<script>
  // Ordna (Studio → Ordna): drop a pile of footage → two timelines for DaVinci Resolve (Main on track 1 with Secondary on track 2, and B-roll): Main (the continuous camera),
  // Secondary (the other camera's detached clips, lined up with Main by sound) and B-roll (the rest). The decisions
  // and the FCPXML are pure (views/ordna/ordna.js); sidecar/footage.py measures the clips and matches the sound.
  // Nothing is ever written next to the clips: the timeline files go to a folder you pick.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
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

<div class="or">
  <div class="wrap vdrop-wrap scroll">
    <section class="bins card" aria-label={OR.cameras}>
      <div class="bin-head">
        <strong>{OR.cameras}</strong>
        <button class="chip" type="button" aria-pressed={selectedBin === '__auto'} onclick={() => selectedBin = '__auto'} disabled={busy}>{OR.autoImport}</button>
        <button class="btn sm" type="button" onclick={addBin} disabled={busy}>{OR.addCamera}</button>
      </div>
      <p class="small muted">{OR.binHint}</p>
      <div class="cams">
        {#each bins as bin (bin.id)}
          <div class="cam" class:target={selectedBin === bin.id}>
            <div class="cam-top">
              <input class="input bin-name" aria-label={OR.cameraName} bind:value={bin.name} disabled={busy} />
              <span class="small muted">{OR.count(good.filter(c => c.binId === bin.id).length)}</span>
            </div>
            <div class="cam-set">
              <button class="chip" type="button" aria-pressed={selectedBin === bin.id} aria-label={`${OR.importHere}: ${bin.name}`} onclick={() => selectedBin = bin.id} disabled={busy}>{OR.importHere}</button>
              <button class="chip" type="button" aria-pressed={referenceBin === bin.id} aria-label={`${OR.reference}: ${bin.name}`} onclick={() => { if (referenceBin !== bin.id) setReference(bin.id); }} disabled={busy}>{OR.reference}</button>
            </div>
          </div>
        {/each}
      </div>
    </section>
    <div class="drop vdrop" class:over class:compact={good.length > 0} role="group">
      <Icon name="video" size={good.length ? 24 : 40} />
      <div class="drop-text">
        <strong>{OR.dropTitle}</strong>
        <span class="muted small">{OR.dropHint} · {OR.importingTo}: {selectedBin === '__auto' ? OR.autoImport : bins.find(b => b.id === selectedBin)?.name}</span>
      </div>
      <div class="picks">
        <button class="btn" type="button" onclick={pickFolder} disabled={busy}>{OR.pickFolder}</button>
        <button class="btn" type="button" onclick={pickFiles} disabled={busy}>{OR.pickFiles}</button>
      </div>
    </div>

    {#if busy}
      <div class="card job" role="status">
        <div class="jt">
          <strong>{status}</strong>
          <div class="progress"><span style="width: {pct}%"></span></div>
        </div>
        <span class="small muted pcts">{pct}%</span>
        <button class="btn sm" type="button" onclick={cancelJob}>{OR.cancel}</button>
      </div>
    {/if}

    {#if incompatible && !busy}
      <div class="card small err" role="alert">{OR.oldMatcher}</div>
    {:else if syncFailed && waitingSync && !busy}
      <div class="card small" role="alert">{OR.syncFailed} <button class="link small" type="button" onclick={syncMissing}>{OR.resync}</button></div>
    {/if}

    {#if good.length}
      <div class="bar">
        <span class="small muted">{OR.summary(n.main, tls.secondary.items.length, n.broll, tls.unmatched.items.length)}</span>
        <span class="spacer"></span>
        <button class="btn sm" type="button" onclick={syncMissing} disabled={busy || !canSync}>{OR.syncNow}</button>
        <button class="link small" type="button" onclick={() => retry()} disabled={busy || !canRetry}>{OR.retryAll}</button>
        <button class="link small" type="button" title={OR.reportTip} onclick={copyReport}>{OR.report}</button>
        <button class="link small" type="button" onclick={reset} disabled={busy}>{OR.clear}</button>
      </div>

      {#if good.length > 1 && !good.some(c => c.role === 'secondary')}<p class="small muted note">{OR.needSecondary}</p>{/if}
      {#if n.secondary && !good.some(c => c.role === 'main' && c.audio)}<p class="small err" role="alert">{OR.needSound}</p>{/if}
      {#if overlaps.length}<p class="small err" role="alert">{OR.overlapWarning}</p>{/if}
      <section class="preview card" aria-label={OR.preview}>
        <strong>{OR.preview}</strong><span class="small muted">{OR.previewHint}</span>
        {#each bins as bin (bin.id)}
          {@const items = [...tls.main.items, ...tls.secondary.items].filter(it => it.clip.binId === bin.id)}
          <div class="preview-row"><span class="small truncate" title={bin.name}>{bin.name}</span><div class="track" aria-label={`${bin.name}: ${items.length} clips`}>
            {#each items as it (it.clip.id)}<span class="segment" class:adjusted={!!it.clip.frameAdjustment} style={`left:${Math.max(0, it.at / previewLength * 100)}%;width:${Math.max(0.5, it.clip.duration / previewLength * 100)}%`} title={`${it.clip.name} · ${O.clock(it.at)} · ${syncText(it.clip) || OR.reference}`}></span>{/each}
          </div></div>
        {/each}
      </section>
      {#each groups as g (g.role)}
        <section class="grp" aria-label={g.label}>
          <div class="gh">
            <strong>{g.label}</strong>
            <span class="small muted">{g.hint}</span>
            <span class="spacer"></span>
            <span class="small muted">{OR.count(g.tl.items.length)}{g.tl.length ? ` · ${O.clock(g.tl.length)}` : ''}</span>
          </div>
          {#each g.tl.items as it (it.clip.id)}
            {@const c = it.clip}
            <div class="row card">
              <div class="rt">
                <strong class="truncate" title={c.path}>{c.name}</strong>
                <span class="small muted truncate">{O.clock(c.duration)} · {c.width}×{c.height} · {Math.round(c.fps * 100) / 100} fps · {when(c.start)}{c.startSource === 'file' ? ' *' : ''}{g.role === 'broll' || it.at === null ? '' : ` · @ ${O.clock(it.at)}`}</span>
              </div>
              {#if orderWarnings.has(c.id)}<span class="small err">{OR.orderWarning}</span>{/if}
              {#if syncText(c)}<span class="small chip" class:ok={c.sync?.method === 'audio'}>{syncText(c)}</span>{/if}
              <select class="select sel" aria-label={OR.moveCamera} title={OR.moveCamera} value={c.binId} onchange={(e) => assignBin(c, e.currentTarget.value)} disabled={busy}>
                {#each bins as bin}<option value={bin.id}>{bin.name}</option>{/each}
              </select>
              <label class="check small"><input type="checkbox" checked={c.role === 'broll'} onchange={(e) => setBroll(c, e.currentTarget.checked)} disabled={busy} /> B-roll</label>
              {#if c.role === 'secondary'}
                <div class="adjust">{#if it.at !== null}<button class="btn sm" type="button" title={OR.backFrame} aria-label={`${OR.backFrame}: ${c.name}`} onclick={() => adjust(c, -1)} disabled={busy}>−1f</button><button class="btn sm" type="button" title={OR.forwardFrame} aria-label={`${OR.forwardFrame}: ${c.name}`} onclick={() => adjust(c, 1)} disabled={busy}>+1f</button>{/if}<button class="link small" type="button" onclick={() => retry([c.id])} disabled={busy || !canRetry || !c.audio}>{OR.retryOne}</button></div>
              {/if}
              <button class="btn ghost sm" type="button" aria-label={OR.remove} title={OR.remove} onclick={() => remove(c.id)} disabled={busy}>✕</button>
            </div>
          {:else}
            <p class="small muted none">{OR.empty}</p>
          {/each}
        </section>
      {/each}

      {#if broken.length}
        <p class="small err">{OR.unreadable(broken.length)} {broken.slice(0, 3).map((c) => basename(c.path)).join(', ')}{broken.length > 3 ? '…' : ''}</p>
      {/if}

      <p class="small muted">{OR.notice}</p>
      <div class="go">
        <button class="btn primary" type="button" title={OR.exportTip} onclick={exportAll} disabled={busy || !good.length}>{OR.export}</button>
      </div>
    {:else if !busy}
      <p class="muted small explain">{OR.explain}</p>
    {/if}
  </div>
</div>

<style>
  .bins, .preview { padding: 14px; display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; }
  .bins p, .note { margin: 0; }
  .bin-head, .preview-row, .adjust, .cam-top, .cam-set { display: flex; align-items: center; gap: 8px; }
  .bin-head { flex-wrap: wrap; }
  .bin-head strong { flex: 1; }
  .cams { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
  .cam { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid var(--line); border-radius: 10px; }
  .cam.target { border-color: var(--lg-accent); }
  .bin-name { flex: 1; min-width: 0; }
  .cam-top span { white-space: nowrap; }
  .preview-row > span { width: 110px; flex-shrink: 0; }
  .track { position: relative; flex: 1; height: 20px; background: var(--track); border-radius: 4px; overflow: hidden; }
  .segment { position: absolute; top: 3px; height: 14px; background: var(--lg-accent); border-radius: 3px; box-shadow: inset 0 0 0 1px var(--bg); }
  .segment.adjusted { background: #4984dc; }
  .row, .bar { flex-wrap: wrap; }
  .row .rt { min-width: 130px; }
  .sel { width: auto; max-width: 180px; }
  .or { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .wrap { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 48px 40px 32px; overflow-y: auto; }
  .wrap > * { width: min(820px, 100%); }
  .drop {
    border-radius: 16px; border: 1.5px dashed var(--line-strong); background: var(--bg-sunken); flex-shrink: 0; padding: 28px 16px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--fg);
  }
  .drop :global(svg) { color: var(--accent-fg); margin-bottom: 6px; flex-shrink: 0; }
  .drop-text { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; text-align: center; }
  .drop.compact { height: auto; flex-direction: row; flex-wrap: wrap; justify-content: flex-start; gap: 12px; padding: 12px 14px; }
  .drop.compact :global(svg) { margin: 0; }
  .drop.compact .drop-text { flex: 1 1 260px; align-items: flex-start; text-align: left; gap: 2px; }
  .drop.compact .picks { margin: 0; }
  .drop strong { font-size: 15px; }
  .drop.over { border-color: var(--lg-accent); background: var(--accent-soft); }
  .picks { display: flex; gap: 8px; margin-top: 6px; }
  .job { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-color: var(--lg-accent); }
  .jt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .pcts { min-width: 4ch; text-align: right; }
  .bar { display: flex; align-items: center; gap: 12px; }
  .grp { display: flex; flex-direction: column; gap: 6px; }
  .gh { display: flex; align-items: baseline; gap: 10px; padding-top: 6px; flex-wrap: wrap; }
  .row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; }
  .rt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .chip { padding: 2px 8px; border-radius: 99px; background: var(--track); color: var(--lg-muted); white-space: nowrap; }
  .chip.ok { color: var(--ok-fg); }
  .none { margin: 0; padding: 4px 2px; }
  .err { color: var(--danger-fg); margin: 0; }
  .go { display: flex; justify-content: flex-end; padding-top: 4px; }
  .explain { margin: 0; }
  @media (max-width: 960px) { .wrap { padding: 20px 14px; } }
</style>
