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
  let phase = $state('idle');        // idle | probe | sync
  let pct = $state(0);
  let status = $state('');
  let over = $state(false);
  let reqId = null;
  let finish = null;                 // settles the running job: { ok(payload), fail(message) }
  let stopped = false;
  let syncFailed = $state(false);    // the last sound match ended in an error or was stopped: Secondary sits by camera time

  const busy = $derived(phase !== 'idle');
  const good = $derived(clips.filter((c) => !c.error));
  const broken = $derived(clips.filter((c) => c.error));
  const n = $derived(O.counts(clips));
  const tls = $derived(O.timelines(clips));
  const groups = $derived([
    { role: 'main', label: OR.roleMain, hint: OR.mainHint, tl: tls.main },
    { role: 'secondary', label: OR.roleSecondary, hint: OR.secondaryHint, tl: tls.secondary },
    { role: 'broll', label: OR.roleBroll, hint: OR.brollHint, tl: tls.broll },
  ]);
  const waitingSync = $derived(good.some((c) => c.role === 'secondary' && c.audio && !c.sync));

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
      const fresh = done.clips.map((raw) => O.clipFrom(raw, uuid()));
      clips = [...clips, ...fresh];
      O.classify(clips);
      const bad = fresh.filter((c) => c.error).length;
      toast(OR.added(fresh.length - bad), 'ok');
      if (bad) toast(OR.unreadable(bad), 'warn');
    } catch (e) { fail(e); return; }
    await syncMissing();
  }

  /** Line the Secondary clips' sound up with Main (only those with no answer yet). */
  async function syncMissing() {
    const job = O.syncJob(clips);
    if (!job) return;
    try {
      const done = await runJob(job, 'sync', OR.syncing);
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
  function setRole(c, role) {
    if (!O.ROLES.includes(role) || c.role === role) return;
    c.role = role; c.manual = true; c.auto = false; c.tried = true;
    if (role === 'secondary') c.sync = null;       // matched against Main on the next sync
    if (role === 'secondary' && !busy) syncMissing();
  }
  async function copyReport() {
    try { await navigator.clipboard.writeText(O.report(clips)); toast(OR.reportDone, 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
  }
  const remove = (id) => { clips = clips.filter((c) => c.id !== id); O.classify(clips); };
  const reset = () => { clips = []; };

  // ── export ───────────────────────────────────────────────────────────────
  const today = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  async function exportAll() {
    const files = O.exportFiles(clips);
    if (!files.length) return;
    if (waitingSync && !await confirm(OR.exportUnsynced, { yes: OR.export, no: OR.cancel })) return;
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
  const roleLabel = (r) => ({ main: OR.roleMain, secondary: OR.roleSecondary, broll: OR.roleBroll })[r];
  const syncText = (c) => (c.role !== 'secondary' ? '' : !c.audio ? OR.syncNone : !c.sync ? OR.syncWait : c.sync.method === 'audio' ? OR.syncAudio(c.sync.shift) : c.sync.method === 'clock' ? OR.syncClock(c.sync.shift) : c.sync.confidence > 0 ? `${OR.syncTime} (${OR.syncBest(c.sync.confidence)})` : OR.syncTime);
</script>

<div class="or">
  <div class="wrap vdrop-wrap scroll">
    <div class="drop vdrop" class:over role="group">
      <Icon name="video" size={40} />
      <strong>{OR.dropTitle}</strong>
      <span class="muted">{OR.dropHint}</span>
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

    {#if syncFailed && waitingSync && !busy}
      <div class="card small" role="alert">{OR.syncFailed} <button class="link small" type="button" onclick={syncMissing}>{OR.resync}</button></div>
    {/if}

    {#if good.length}
      <div class="bar">
        <span class="small muted">{OR.summary(n.main, n.secondary, n.broll)}</span>
        <span class="spacer"></span>
        {#if waitingSync && !busy}<button class="link small" type="button" title={OR.resyncTip} onclick={syncMissing}>{OR.resync}</button>{/if}
        <button class="link small" type="button" title={OR.reportTip} onclick={copyReport}>{OR.report}</button>
        <button class="link small" type="button" onclick={reset} disabled={busy}>{OR.clear}</button>
      </div>

      {#each groups as g (g.role)}
        <section class="grp" aria-label={g.label}>
          <div class="gh">
            <strong>{g.label}</strong>
            <span class="small muted">{g.hint}</span>
            <span class="spacer"></span>
            <span class="small muted">{OR.count(g.tl.items.length)}{g.tl.items.length ? ` · ${O.clock(g.tl.length)}` : ''}</span>
          </div>
          {#each g.tl.items as it (it.clip.id)}
            {@const c = it.clip}
            <div class="row card">
              <div class="rt">
                <strong class="truncate" title={c.path}>{c.name}</strong>
                <span class="small muted truncate">{O.clock(c.duration)} · {c.width}×{c.height} · {Math.round(c.fps * 100) / 100} fps · {when(c.start)}{c.startSource === 'file' ? ' *' : ''}{g.role === 'broll' ? '' : ` · @ ${O.clock(it.at)}`}</span>
              </div>
              {#if syncText(c)}<span class="small chip" class:ok={c.sync?.method === 'audio' || c.sync?.method === 'clock'}>{syncText(c)}</span>{/if}
              <select class="sel" aria-label={OR.roleTip} title={OR.roleTip} value={c.role} onchange={(e) => setRole(c, e.currentTarget.value)} disabled={busy}>
                {#each O.ROLES as r}<option value={r}>{roleLabel(r)}</option>{/each}
              </select>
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
  .or { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .wrap { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 48px 40px 32px; overflow-y: auto; }
  .wrap > * { width: min(820px, 100%); }
  .drop {
    border-radius: 16px; border: 1.5px dashed var(--line-strong); background: var(--bg-sunken); flex-shrink: 0; padding: 28px 16px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--fg);
  }
  .drop :global(svg) { color: var(--accent-fg); margin-bottom: 6px; }
  .drop strong { font-size: 15px; }
  .drop.over { border-color: var(--accent); background: var(--accent-soft); }
  .picks { display: flex; gap: 8px; margin-top: 6px; }
  .job { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-color: var(--accent); }
  .jt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .pcts { min-width: 4ch; text-align: right; }
  .bar { display: flex; align-items: center; gap: 12px; }
  .grp { display: flex; flex-direction: column; gap: 6px; }
  .gh { display: flex; align-items: baseline; gap: 10px; padding-top: 6px; }
  .row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; }
  .rt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .chip { padding: 2px 8px; border-radius: 99px; background: var(--track); color: var(--muted); white-space: nowrap; }
  .chip.ok { color: var(--ok-fg); }
  .sel { min-width: 104px; }
  .none { margin: 0; padding: 4px 2px; }
  .err { color: var(--danger-fg); margin: 0; }
  .go { display: flex; justify-content: flex-end; padding-top: 4px; }
  .explain { margin: 0; }
</style>
