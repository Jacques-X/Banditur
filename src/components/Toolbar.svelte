<script>
  import { onMount, tick, untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { app, openTool, openSection, openPage, openSettings } from '../lib/app.svelte.js';
  import { SECTIONS, itemActive, activeSection } from '../lib/nav-sections.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { keys, isMac } from '../lib/platform.js';
  const drag = isMac() ? '' : undefined;   // data-tauri-drag-region only with the overlay title bar

  import { upd } from '../lib/updates.svelte.js';
  import { needsAttention } from '../lib/updates.js';

  // A dot on the Settings button while commits wait on GitHub or an update was built but not installed.
  const update = $derived(needsAttention(upd.status) && !upd.running);

  // Two sections (lib/nav-sections.js). A name opens the section's home page (a card per page). While you are in a
  // section (on one of its pages or its home page) its pages sit next to its name; the other names are folded. So the
  // bar is a plain function of where you are, with no hover or timer state. Awdjo only shows when this engine has it.
  const sections = $derived(SECTIONS.map((sec) => ({ ...sec, items: sec.items.filter((i) => i.id !== 'awdjo' || awdjoOk()) })));
  // Hovering a section's name peeks at its pages: after a short delay the section opens (and the one you are in folds)
  // for as long as the pointer stays on the bar, then the bar goes back to where you are. Pressing the name still opens the home page.
  let peek = $state(null);
  const shown = $derived(peek ?? activeSection(app));
  const widest = $derived(sections.reduce((w, s) => (s.items.length > w.items.length ? s : w), sections[0]).id);
  let probe = $state(false);     // while measuring, the widest section is drawn open

  // The pill is centred, so a section opening or folding would move the name the user just pressed or hovered.
  // Instead that name stays where it is and the rest of the bar moves around it. Every change is one Web Animation
  // run by the browser (no per-frame script): the section that opens grows from its current width, the one that
  // folds shrinks to nothing, and the pill is shifted by the difference (`shift`), all on the same easing and
  // clock, so the name's position stays exactly where it was for the whole slide. The shift is clamped so the pill
  // never touches the app name or the buttons at the right, and it glides back to the centre when the pointer
  // leaves the bar. Interrupting a slide restarts from what is on screen, so nothing jumps.
  let shift = $state(0);
  let anchor = null;             // { id, x0 }: the name pressed or hovered and where its left edge was
  let leaveTimer, peekTimer, prevShown;
  const PEEK_DELAY = 140, PEEK_LEAVE = 300;
  const SLIDE = { duration: 380, easing: 'cubic-bezier(0.45, 0, 0.2, 1)' };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Where the pill is on screen right now (a running slide included), in px. */
  const visualShift = () => new DOMMatrix(getComputedStyle(navEl).transform).m41;
  function limits(cur) {
    const r = navEl.getBoundingClientRect();
    const natural = r.left - cur;
    const brandRight = leftEl.lastElementChild?.getBoundingClientRect().right ?? 0;
    const rightLeft = rightEl.firstElementChild?.getBoundingClientRect().left ?? barEl.clientWidth;
    return [Math.min(0, brandRight + 14 - natural), Math.max(0, rightLeft - 14 - (natural + r.width))];
  }
  function glide(from, to) {
    for (const a of navEl.getAnimations()) a.cancel();
    if (!calm() && from !== to) navEl.animate({ transform: [`translateX(${from}px)`, `translateX(${to}px)`] }, SLIDE);
  }
  /** One section's pages open or fold, starting from the width and opacity they have on screen now. */
  function slide(id, opening) {
    const wrap = navEl.querySelector(`[data-sec="${id}"] .kids-wrap`), kids = wrap?.firstElementChild;
    if (!wrap || !kids) return;
    const to = opening ? kids.offsetWidth : 0;
    // The DOM already shows the new state, so what the section looked like a moment ago is only known from a slide
    // still running; otherwise it was fully folded (opening) or fully open (folding).
    const running = wrap.getAnimations().length > 0;
    const from = running ? wrap.getBoundingClientRect().width : (opening ? 0 : kids.offsetWidth);
    const o = running ? parseFloat(getComputedStyle(kids).opacity) : (opening ? 0 : 1);
    for (const a of [...wrap.getAnimations(), ...kids.getAnimations()]) a.cancel();
    if (calm() || from === to) return;
    wrap.animate({ width: [`${from}px`, `${to}px`] }, SLIDE);
    kids.animate({ opacity: [o, opening ? 1 : 0] }, SLIDE);
  }
  function hoverSection(id) {
    clearTimeout(peekTimer);
    if (id === shown) return;
    peekTimer = setTimeout(() => {
      const x0 = navEl?.querySelector(`[data-head="${id}"]`)?.getBoundingClientRect().left;
      if (x0 === undefined) return;
      anchor = { id, x0 };
      peek = id;
      tick().then(() => { anchor = null; });
    }, PEEK_DELAY);
  }
  function pressName(id) {
    clearTimeout(peekTimer); peek = null;
    const x0 = navEl.querySelector(`[data-head="${id}"]`)?.getBoundingClientRect().left;
    anchor = x0 === undefined ? null : { id, x0 };
    openSection(id);
    // Same section again: nothing changes, so nothing will settle the anchor.
    tick().then(() => { anchor = null; });
  }
  $effect(() => {
    const now = shown;           // runs after the DOM shows the new section
    untrack(() => {
      if (!navEl) return;
      if (prevShown === undefined || now === prevShown) { prevShown = now; return; }
      const old = prevShown; prevShown = now;
      const cur = visualShift();
      let to = 0;
      if (anchor) {
        const head = navEl.querySelector(`[data-head="${anchor.id}"]`);
        if (head) {
          const [lo, hi] = limits(cur);
          to = Math.min(Math.max(cur + anchor.x0 - head.getBoundingClientRect().left, lo), hi);
        }
        anchor = null;
      }
      if (old) slide(old, false);
      if (now) slide(now, true);
      glide(cur, to);
      shift = to;
    });
  });
  const pointerIn = () => clearTimeout(leaveTimer);
  const pointerOut = () => {
    clearTimeout(peekTimer); clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      const had = peek !== null;
      peek = null;
      if (!had && shift) { glide(visualShift(), 0); shift = 0; }   // nothing was peeking, so only the pill drifts back
    }, PEEK_LEAVE);
  };

  // The tabs sit in the middle, so they fit when they are no wider than the bar minus twice the
  // wider side. Try icon + label, then label only, then icon only, and keep the first that fits (the section names always show; only the pages of the other sections fold).
  let mode = $state('full');
  let barEl = $state(), navEl = $state(), leftEl = $state(), rightEl = $state();
  const sideWidth = (el) => [...el.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0) + 14 * Math.max(0, el.children.length - 1);
  async function fit() {
    if (!barEl || !navEl) return;
    for (const a of navEl.getAnimations()) a.cancel();
    shift = 0;
    probe = true;                // measure with the widest section open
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
    return () => { ro.disconnect(); clearTimeout(leaveTimer); clearTimeout(peekTimer); };
  });
</script>


<!-- macOS: an overlay title bar, so this bar is the drag region and leaves room for the traffic lights.
     Windows: a native title bar sits above (no drag region, no spacer; CSS [data-os=windows]). -->
<header class="bar" data-tauri-drag-region={drag} bind:this={barEl}>
  <div class="side-l" data-tauri-drag-region={drag} bind:this={leftEl}>
    <div class="lights" data-tauri-drag-region={drag} aria-hidden="true"></div>

    <span class="brand" data-tauri-drag-region={drag}><span class="swatch" aria-hidden="true">B</span><span class="truncate">Banditur</span></span>
  </div>

  <nav class="tabs {mode}" style:transform={shift ? `translateX(${shift}px)` : undefined} aria-label="Navigazzjoni" bind:this={navEl}
       onpointerenter={pointerIn} onpointerleave={pointerOut}>
    <button type="button" class="tab home-tab" aria-current={app.view === 'home' ? 'page' : undefined}
            title="Home (0)" aria-label="Home" onclick={() => openTool(null)}>
      <Icon name="home" size={16} />
    </button>
    {#each sections as sec (sec.id)}
      {@const isOpen = shown === sec.id || (probe && sec.id === widest)}
      <span class="sep" aria-hidden="true"></span>
      <div class="sec" class:open={isOpen} data-sec={sec.id} role="group" aria-label={sec.label}
           onpointerenter={() => hoverSection(sec.id)} onpointerleave={() => clearTimeout(peekTimer)}>
        <button type="button" class="tab head" data-head={sec.id} aria-current={app.view === 'section' && app.section === sec.id ? 'page' : undefined}
                title="{sec.label}: {sec.items.map((i) => i.label).join(', ')}" onclick={() => pressName(sec.id)}>{sec.label}</button>
        <div class="kids-wrap" inert={!isOpen}><div class="kids">
          {#each sec.items as t (t.id)}
            <button type="button" class="tab item" aria-current={itemActive(t, app) ? 'page' : undefined}
                    title={t.key ? `${t.label} (${keys('⌘' + t.key)})` : t.label} aria-label={t.label} onclick={() => { peek = null; openPage(t); }}>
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
  /* A section: its name, and (while you are in it) its pages in a card next to the name. Layout changes at once;
     only opacity and a small slide are animated, so nothing is measured or re-flowed during the animation. */
  .sec { display: flex; align-items: center; border-radius: 7px; transition: background-color .38s cubic-bezier(0.45, 0, 0.2, 1), box-shadow .38s cubic-bezier(0.45, 0, 0.2, 1); }
  .sec.open { background: var(--card); box-shadow: var(--shadow-sm); }
  .head { cursor: pointer; font-weight: 600; }     /* one weight, so a name never changes width when its section opens */
  .sec.open .head { color: var(--fg); }
  .head:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
  /* The pages are always laid out; a closed section just has width 0 (the slide animates the width, see slide()).
     The padding and negative margin leave room for the shadow of the open page, which overflow would otherwise clip. */
  .kids-wrap { box-sizing: content-box; width: 0; overflow: hidden; padding: 4px 3px; margin: -4px -3px; }
  .sec.open .kids-wrap { width: auto; }
  .kids { display: flex; align-items: center; gap: 2px; width: max-content; }
  .kids::before { content: ''; align-self: stretch; width: 1px; margin: 4px 2px 4px 0; background: var(--line); flex-shrink: 0; }
  @media (prefers-reduced-motion: reduce) { .sec { transition: none; } }
  .tab:hover { color: var(--fg); }
  .tab[aria-current="page"] { background: var(--card); color: var(--fg); font-weight: 600; box-shadow: var(--shadow-sm), inset 0 -2px 0 var(--accent); }
  :global(:root[data-theme="dark"]) .tab[aria-current="page"] { background: #3A3631; }
  .sep { width: 1px; height: 16px; background: var(--line-strong); margin: 0 4px; }
  .find { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border: 1px solid var(--line); border-radius: 7px; background: var(--card); color: var(--muted); }
  .find:hover { color: var(--fg); border-color: var(--line-strong); }
  .gear { position: relative; width: 32px; height: 32px; border-radius: 7px; border: 0; background: transparent; color: var(--muted); display: grid; place-items: center; }
  .updot { position: absolute; top: 5px; right: 5px; width: 8px; height: 8px; border-radius: 4px; background: var(--accent); border: 1.5px solid var(--bar, var(--card)); }
  .gear:hover, .gear[aria-current="page"] { background: var(--track); color: var(--fg); }

</style>
