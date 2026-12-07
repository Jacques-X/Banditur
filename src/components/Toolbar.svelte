<script>
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { app, go, openTool, openBackend, openSettings } from '../lib/app.svelte.js';
  import { SECTIONS, itemActive, activeSection } from '../lib/nav-sections.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { keys, isMac } from '../lib/platform.js';
  const drag = isMac() ? '' : undefined;   // data-tauri-drag-region only with the overlay title bar

  import { upd } from '../lib/updates.svelte.js';
  import { needsAttention } from '../lib/updates.js';

  // A dot on the Settings button while commits wait on GitHub or an update was built but not installed.
  const update = $derived(needsAttention(upd.status) && !upd.running);

  // Three sections (lib/nav-sections.js). Only the names show; hovering (after a short delay) or clicking a name
  // slides its pages out sideways, inline in the bar. One section is open at a time. Awdjo only shows when this engine has it.
  const sections = $derived(SECTIONS.map((sec) => ({ ...sec, items: sec.items.filter((i) => i.id !== 'awdjo' || awdjoOk()) })));
  const here = $derived(activeSection(app));

  // `open` is the section the user asked for; null means "none asked", and then the section holding the current
  // page stays out (Studio while you are in Traskrittura). '' is a click that folded everything.
  let open = $state(null);
  const shown = $derived(open === null ? here : (open || null));
  let pinned = $state(false);    // opened by a click or the keyboard: stays until Esc, a pick, an outside click or the same name again
  let probe = $state(false);     // while measuring, Studio (the widest) is drawn open
  let openTimer, closeTimer, raf;
  const HOVER_OPEN = 150, HOVER_CLOSE = 300;
  const stopTimers = () => { clearTimeout(openTimer); clearTimeout(closeTimer); };

  // The pill is centred, so opening a section would slide the name under the pointer away. Instead the name the
  // user pressed or hovered stays where it is and everything else moves around it: for the length of the slide
  // the pill is shifted by whatever keeps that name's left edge still (`shift`). It is clamped so the pill never
  // runs into the name or the buttons at the sides, and it is recentred when the pointer leaves the bar.
  let shift = $state(0);
  let recentring = $state(false);
  /** How far the pill may move left (min) and right (max) before it touches the name or the buttons at the sides. */
  function limits() {
    const r = navEl.getBoundingClientRect();
    const natural = r.left - shift;
    const brandRight = leftEl.lastElementChild?.getBoundingClientRect().right ?? 0;
    const rightLeft = rightEl.firstElementChild?.getBoundingClientRect().left ?? barEl.clientWidth;
    return [brandRight + 14 - natural, rightLeft - 14 - (natural + r.width)];
  }
  let foldedId = null;           // a name the user just folded: hovering it again does not reopen it until the pointer has left
  function choose(id, pin, value = id) {
    const head = id ? navEl.querySelector(`[data-head="${id}"]`) : null;
    const x0 = head?.getBoundingClientRect().left;
    open = value; pinned = pin; foldedId = value === '' ? id : null;
    if (x0 === undefined) return;
    cancelAnimationFrame(raf);
    recentring = false;
    const t0 = performance.now();
    const step = () => {
      const [lo, hi] = limits();
      shift = Math.min(Math.max(shift + x0 - head.getBoundingClientRect().left, Math.min(lo, 0)), Math.max(hi, 0));
      if (performance.now() - t0 < 280) raf = requestAnimationFrame(step);
    };
    tick().then(step);
  }
  function recentre() { cancelAnimationFrame(raf); recentring = true; shift = 0; }
  function hoverIn(id) {
    clearTimeout(closeTimer);
    if (shown === id && open !== null) return;
    if (foldedId === id) return;
    clearTimeout(openTimer);
    if (pinned) return;          // a pinned section stays until the user closes it
    if (shown === id) { open = id; return; }
    openTimer = setTimeout(() => choose(id, false), shown ? 0 : HOVER_OPEN);
  }
  function hoverOut() {
    clearTimeout(openTimer);
    if (pinned) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { open = null; foldedId = null; recentre(); }, HOVER_CLOSE);
  }
  function close(refocus = false, centre = true) {
    stopTimers();
    const was = shown;
    open = null; pinned = false; foldedId = null;
    if (centre) recentre();
    if (refocus && was) navEl?.querySelector(`[data-head="${was}"]`)?.focus();
  }
  function toggle(id) {
    stopTimers();
    if (shown === id && pinned) choose(id, false, '');   // fold it; the name stays under the pointer
    else choose(id, true);
  }
  function pick(item) {
    close(false, false);        // the pointer is on the page just pressed: do not move the bar under it
    if (item.kind === 'view') go(item.id);
    else if (item.kind === 'tool') openTool(item.id);
    else openBackend(item.id);
  }
  /** Keyboard: → on a name opens its section and moves in; ← / → walk the pages; Esc folds and returns to the name. */
  function navkey(e) {
    if (e.key === 'Escape' && shown) { e.preventDefault(); close(true); return; }
    const t = e.target;
    const sec = t.closest?.('[data-sec]')?.dataset.sec;
    if (!sec) return;
    if (t.dataset.head && e.key === 'ArrowRight') {
      e.preventDefault(); choose(sec, true);
      tick().then(() => navEl.querySelector(`[data-sec="${sec}"] .kids .tab`)?.focus());
    } else if (t.closest('.kids') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const all = [...navEl.querySelectorAll(`[data-sec="${sec}"] .kids .tab`)];
      const i = all.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1);
      if (i < 0) close(true); else all[Math.min(i, all.length - 1)]?.focus();
    }
  }
  function outside(e) { if ((open || pinned) && !navEl?.contains(e.target)) close(); }
  function focusout(e) { if (pinned && shown && !navEl?.contains(e.relatedTarget)) close(); }

  // The tabs sit in the middle, so they fit when they are no wider than the bar minus twice the
  // wider side. Try icon + label, then label only, then icon only, and keep the first that fits (the section names always show; only their pages fold).
  let mode = $state('full');
  let barEl = $state(), navEl = $state(), leftEl = $state(), rightEl = $state();
  const sideWidth = (el) => [...el.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0) + 14 * Math.max(0, el.children.length - 1);
  async function fit() {
    if (!barEl || !navEl) return;
    shift = 0; recentring = false;
    probe = true;                // measure with Studio open: the widest the pill gets
    for (const m of ['full', 'text', 'icon']) {
      mode = m;
      await tick();
      const room = barEl.clientWidth - 30 - 2 * (Math.max(sideWidth(leftEl), sideWidth(rightEl)) + 14);
      if (navEl.scrollWidth <= room) break;
    }
    probe = false;
  }
  onMount(() => {
    const ro = new ResizeObserver(() => fit());
    ro.observe(barEl);
    return () => { ro.disconnect(); stopTimers(); cancelAnimationFrame(raf); };
  });
</script>


<!-- macOS: an overlay title bar, so this bar is the drag region and leaves room for the traffic lights.
     Windows: a native title bar sits above (no drag region, no spacer; CSS [data-os=windows]). -->
<svelte:window onpointerdown={outside} />

<header class="bar" data-tauri-drag-region={drag} bind:this={barEl}>
  <div class="side-l" data-tauri-drag-region={drag} bind:this={leftEl}>
    <div class="lights" data-tauri-drag-region={drag} aria-hidden="true"></div>

    <span class="brand" data-tauri-drag-region={drag}><span class="swatch" aria-hidden="true">B</span><span class="truncate">Banditur</span></span>
  </div>

  <nav class="tabs {mode}" class:recentring style:transform={shift ? `translateX(${shift}px)` : undefined} aria-label="Navigazzjoni" bind:this={navEl} onkeydown={navkey} onfocusout={focusout}>
    <button type="button" class="tab home-tab" aria-current={app.view === 'home' ? 'page' : undefined}
            title="Home (0)" aria-label="Home" onclick={() => openTool(null)}>
      <Icon name="home" size={16} />
    </button>
    {#each sections as sec (sec.id)}
      {@const isOpen = shown === sec.id || (probe && sec.id === 'studio')}
      <span class="sep" aria-hidden="true"></span>
      <div class="sec" class:open={isOpen} class:probe data-sec={sec.id} role="group" aria-label={sec.label}
           onpointerenter={() => hoverIn(sec.id)} onpointerleave={hoverOut}>
        <button type="button" class="tab head" data-head={sec.id} data-active={here === sec.id ? '' : undefined}
                aria-expanded={isOpen} aria-controls="kids-{sec.id}" onclick={() => toggle(sec.id)}>{sec.label}</button>
        <div class="kids-wrap"><div class="kids" id="kids-{sec.id}" inert={!isOpen}>
          {#each sec.items as t (t.id)}
            <button type="button" class="tab item" aria-current={itemActive(t, app) ? 'page' : undefined}
                    title={t.key ? `${t.label} (${keys('⌘' + t.key)})` : t.label} aria-label={t.label} onclick={() => pick(t)}>
              <Icon name={t.icon} size={16} cls="ti" /><span class="lbl">{t.label}</span>
            </button>
          {/each}
        </div></div>
      </div>
    {/each}
  </nav>

  <div class="side-r" bind:this={rightEl}>
    <button class="find" type="button" title="Mur fejn trid ({keys('⌘K')})" aria-label="Mur fejn trid ({keys('⌘K')})" onclick={() => (app.palette = true)}>
      <Icon name="search" size={14} /><kbd>{keys('⌘K')}</kbd>
    </button>
    <button class="gear" type="button" aria-label={update ? `Settings (${keys('⌘,')}): hemm aġġornament` : `Settings (${keys('⌘,')})`} title={update ? `Settings (${keys('⌘,')}): hemm aġġornament li jistenna` : `Settings (${keys('⌘,')})`}
            aria-current={app.view === 'settings' ? 'page' : undefined} onclick={() => openSettings()}>
      <Icon name="sliders" size={17} />
      {#if update}<span class="updot" aria-hidden="true"></span>{/if}
    </button>
  </div>
</header>

<style>
  .bar {
    height: 52px; flex-shrink: 0; position: relative; z-index: 20;
    display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 14px; padding: 0 14px 0 16px;
    background: var(--bar); border-bottom: 1px solid var(--line);
  }
  .lights { width: 64px; align-self: stretch; }
  :global(:root[data-os="windows"]) .lights { display: none; }
  :global(:root[data-os="windows"]) .bar { padding-left: 14px; }
  .brand { min-width: 0; display: flex; align-items: center; gap: 8px; height: 30px; color: var(--fg); font-weight: 600; }
  .swatch { width: 20px; height: 20px; border-radius: 5px; background: var(--accent-fill); color: var(--on-accent); font-size: 11px; font-weight: 700; display: grid; place-items: center; flex-shrink: 0; }
  .side-l { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .side-r { display: flex; align-items: center; justify-content: flex-end; gap: 6px; min-width: 0; }
  .tabs.recentring { transition: transform .18s ease; }
  .tabs { display: flex; align-items: center; background: var(--track); border-radius: 9px; padding: 3px; }
  .tab {
    display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 7px;
    background: transparent; color: var(--muted); white-space: nowrap;
  }
  .home-tab { padding: 0 10px; }
  .tab :global(svg) { flex-shrink: 0; }
  /* The bar picks one style for every tab (see fit()): icon + label, label only, or icon only. */
  .tabs.text :global(svg.ti) { display: none; }
  .tabs.icon .lbl { display: none; }
  .tabs.text .tab.item { padding: 0 10px; }
  .tabs.icon .tab.item { padding: 0 9px; }
  /* A section: its name, and its pages in a wrapper that grows from 0 to its natural width (grid 0fr → 1fr). */
  .sec { display: flex; align-items: center; border-radius: 7px; transition: background .15s, box-shadow .15s; }
  .sec.open { background: var(--card); box-shadow: var(--shadow-sm); }
  .kids-wrap { display: grid; grid-template-columns: 0fr; transition: grid-template-columns .18s ease; }
  .sec.open .kids-wrap { grid-template-columns: 1fr; }
  .kids { display: flex; align-items: center; gap: 2px; min-width: 0; overflow: hidden; visibility: hidden; transition: visibility 0s .18s; }
  .sec.open .kids { visibility: visible; transition-delay: 0s; }
  .sec.open .kids::before { content: ''; align-self: stretch; width: 1px; margin: 4px 2px 4px 0; background: var(--line); flex-shrink: 0; }
  .sec.open .head { color: var(--fg); font-weight: 600; }
  .sec.probe .kids-wrap, .sec.probe .kids { transition: none; }
  .head[data-active] { box-shadow: inset 0 -2px 0 var(--accent); }
  .sec.open .head[data-active] { box-shadow: none; }
  @media (prefers-reduced-motion: reduce) { .kids-wrap, .kids, .sec { transition: none; } }
  .tab:hover { color: var(--fg); }
  .tab[aria-current="page"] { background: var(--card); color: var(--fg); font-weight: 600; box-shadow: var(--shadow-sm), inset 0 -2px 0 var(--accent); }
  :global(:root[data-theme="dark"]) .tab[aria-current="page"] { background: #33363E; }
  .sep { width: 1px; height: 16px; background: var(--line-strong); margin: 0 4px; }
  .find { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border: 1px solid var(--line); border-radius: 7px; background: var(--card); color: var(--muted); }
  .find:hover { color: var(--fg); border-color: var(--line-strong); }
  .gear { position: relative; width: 32px; height: 32px; border-radius: 7px; border: 0; background: transparent; color: var(--muted); display: grid; place-items: center; }
  .updot { position: absolute; top: 5px; right: 5px; width: 8px; height: 8px; border-radius: 4px; background: var(--accent); border: 1.5px solid var(--bar, var(--card)); }
  .gear:hover, .gear[aria-current="page"] { background: var(--track); color: var(--fg); }

</style>
