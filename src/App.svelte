<script>
  import { onMount, untrack } from 'svelte';
  import { loadProjects } from './lib/projects.svelte.js';
  import Toolbar from './components/Toolbar.svelte';
  import Toasts from './components/Toasts.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import ConfirmDialog from './components/ConfirmDialog.svelte';
  import UpdatePrompt from './components/UpdatePrompt.svelte';
  import { anyModalOpen } from './components/Modal.svelte';
  import { app, go, openTool, openSettings, effectiveTheme, confirm, toast, TOOLS } from './lib/app.svelte.js';
  import { runHealth } from './lib/health.svelte.js';
  import { startUpdateChecks } from './lib/updates.svelte.js';
  import { guardClose, invoke, isTauri, onDragDrop } from './lib/tauri.js';
  import { routeDrop } from './lib/drop-route.js';
  import { handoff } from './lib/handoff.svelte.js';
  import { handoffTx } from './views/traskrittura/handoff.svelte.js';
  import { CONFIRM } from './strings.js';
  import { modKey } from './lib/platform.js';
  import { refreshCapabilities } from './lib/capabilities.svelte.js';
  import { settleCapabilities } from './lib/app.svelte.js';

  // Home is the first screen, so it is part of the main bundle. Every other screen is
  // its own chunk (FullCalendar and the subtitle editor are the big ones), loaded the
  // first time it is opened; the two main planning screens are fetched ahead when idle.
  import Home from './views/Home.svelte';
  const SCREENS = [
    { key: 'kalendarju', load: () => import('./views/Kalendarju.svelte') },
    { key: 'xoghol', load: () => import('./views/Xoghol.svelte') },
    { key: 'brand', load: () => import('./views/Brand.svelte') },
    { key: 'tool:traskrittura', load: () => import('./views/Traskrittura.svelte') },
    { key: 'tool:murtali', load: () => import('./views/Murtali.svelte') },
    { key: 'tool:awdjo', load: () => import('./views/Awdjo.svelte') },
    { key: 'tool:posts', load: () => import('./views/Posts.svelte') },
    { key: 'tool:ritratti', load: () => import('./views/Ritratti.svelte') },
    { key: 'tool:youtube', load: () => import('./views/YouTube.svelte') },
    { key: 'backend', load: () => import('./views/Backend.svelte') },
    { key: 'section', load: () => import('./views/SectionHome.svelte') },
    { key: 'settings', load: () => import('./views/Settings.svelte') },
  ];

  // A screen is built the first time it is opened and then kept (hidden), so
  // a running job, a half-written post or an open subtitle edit survive
  // switching tabs. `loaded` holds the code (also for screens only fetched ahead);
  // `seen` marks the screens that have been opened and are therefore mounted.
  const key = $derived(app.view === 'studio' ? (app.tool ? `tool:${app.tool}` : 'home') : app.view);
  let seen = $state({});
  let loaded = $state.raw({});
  let failed = $state.raw({});
  const pending = new Map();
  /** Fetch a screen's code once; resolves when it is loaded or has failed. */
  function ensure(k, wanted = true) {
    const screen = SCREENS.find((x) => x.key === k);
    if (!screen || loaded[k]) return Promise.resolve();
    if (wanted && failed[k]) failed = { ...failed, [k]: false };
    if (pending.has(k)) return pending.get(k);
    const p = screen
      .load()
      .then((m) => { loaded = { ...loaded, [k]: m.default }; })
      // A screen only fetched ahead fails quietly and is tried again when it is opened.
      .catch(() => { if (seen[k]) failed = { ...failed, [k]: true }; })
      .finally(() => pending.delete(k));
    pending.set(k, p);
    return p;
  }
  $effect(() => {
    if (!seen[key]) seen[key] = true;
    untrack(() => ensure(key));
  });
  const retry = (k) => ensure(k);

  // After first paint, warm the two main planning screens; other tools load on demand.
  $effect(() => {
    if (!ready) return;
    let stop = false;
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 800));
    const likely = ['kalendarju'];
    const next = (i) => {
      if (stop || i >= likely.length) return;
      idle(async () => {
        if (stop) return;
        await untrack(() => ensure(likely[i], false));
        next(i + 1);
      });
    };
    next(0);
    return () => { stop = true; };
  });

  let ready = $state(false);

  // Theme: follow macOS unless the user picked one; Traskrittura/Posts can stay dark.
  onMount(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    app.systemDark = mq.matches;
    const on = e => (app.systemDark = e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  });
  $effect(() => { document.documentElement.dataset.theme = effectiveTheme(); });

  onMount(async () => {
    await loadProjects();
    ready = true;
    refreshCapabilities().then(settleCapabilities);
    // Tell the app this interface drew (otherwise it falls back to the previous one next launch).
    if (isTauri) invoke('interface_ready').catch(() => {});
    runHealth();
    guardClose(
      () => Object.values(app.busy).some(Boolean),
      () => confirm(CONFIRM.quit_busy, { yes: 'Agħlaq xorta', no: 'Ibqa hawn', danger: true }),
    );
  });

  onMount(() => {
    // Signed in to the server: tell the person about watermark packs others shared (silent otherwise).
    try { if (JSON.parse(localStorage.getItem('banditur_session') || 'null')?.key) import('./views/marka/server-packs.svelte.js').then((m) => m.announceOffers()).catch(() => {}); } catch { /* no storage */ }
  });
  onMount(() => startUpdateChecks()); // GitHub: now and every 3 hours (Settings → Aġġornamenti)

  // Files dropped on a screen that has no drop target of its own go where they belong
  // (lib/drop-route.js). Traskrittura, Murtali, Awdjo and Ritratti handle their own drops.
  let dragging = $state(false);
  const ownsDrop = () => (app.view === 'studio' && ['traskrittura', 'murtali', 'awdjo', 'ritratti'].includes(app.tool));
  onMount(() => onDragDrop(p => {
    if (ownsDrop() || anyModalOpen()) { dragging = false; return; }
    if (p.type === 'enter' || p.type === 'over') { dragging = true; return; }
    dragging = false;
    if (p.type !== 'drop') return;
    const r = routeDrop(p.paths);
    if (!r) { toast('Dawn il-files ma jintużawx hawn: waqqa\' video, RAW jew folder.', 'warn'); return; }
    if (r.to === 'traskrittura') { handoffTx.open = r.paths[0]; openTool('traskrittura'); }
    else if (r.to === 'ritratti') { handoff.ritrattiInput = r.paths[0]; openTool('ritratti'); }
  }));

  function keydown(e) {
    const t = e.target;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
    const mod = modKey(e);
    if (anyModalOpen()) return;
    if (mod && e.key === ',') { e.preventDefault(); openSettings(); return; }
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); app.palette = true; return; }
    if (mod && !e.shiftKey && !e.altKey) {
      const tool = TOOLS.find(x => x.key === e.key);
      if (tool) { e.preventDefault(); openTool(tool.id); return; }
      const top = { 0: 'home', 1: 'kalendarju', 2: 'xoghol' }[e.key];
      if (top) { e.preventDefault(); if (top === 'home') openTool(null); else go(top); return; }
    }
    if (typing || mod || e.altKey) return;
    // Plain number keys switch tabs — but not inside Studio tools, where the editor uses them.
    if (app.view === 'studio' && app.tool) return;
    const views = { 0: 'home', 1: 'kalendarju', 2: 'xoghol' };
    if (views[e.key]) go(views[e.key]);
  }
</script>

<svelte:window onkeydown={keydown} />

<Toolbar />
{#if app.palette}<CommandPalette onclose={() => (app.palette = false)} />{/if}
{#if dragging}
  <div class="dropzone" aria-hidden="true">
    <div class="dz card"><strong>Waqqa' hawn</strong><span class="muted">Video → Traskrittura (Murtali, Awdjo: iftaħ Video → Murtali / Awdjo) · RAW jew folder → Album</span></div>
  </div>
{/if}
<main class="views">
  {#if ready}
    {#if seen.home}<section class="view" hidden={key !== 'home'}><Home /></section>{/if}
    {#each SCREENS as screen (screen.key)}
      {#if seen[screen.key]}
        {@const Screen = loaded[screen.key]}
        <section class="view" hidden={key !== screen.key}>
          {#if Screen}
            <Screen active={key === screen.key} />
          {:else if failed[screen.key]}
            <div class="empty">
              <p>Din l-iskrin ma setgħetx titgħabba.</p>
              <button class="btn" type="button" onclick={() => retry(screen.key)}>Erġa' pprova</button>
            </div>
          {:else}
            <div class="empty"><span class="muted">Qed jitgħabba…</span></div>
          {/if}
        </section>
      {/if}
    {/each}
  {/if}
</main>
<Toasts />
<ConfirmDialog />
<UpdatePrompt />

<style>
  .dropzone { position: fixed; inset: 52px 0 0; z-index: 40; display: grid; place-items: center; background: color-mix(in srgb, var(--bg) 70%, transparent); border: 2px dashed var(--accent); pointer-events: none; }
  .dz { display: flex; flex-direction: column; gap: 6px; align-items: center; padding: 20px 28px; }
  .views { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
</style>
