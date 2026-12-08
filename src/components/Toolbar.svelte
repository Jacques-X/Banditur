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

  // The pill is centred, so a section opening or folding would move the name the user just pressed. Instead that
  // name stays where it is and the rest of the bar moves around it: the pill is shifted by the difference, once,
  // and glides back to the centre when the pointer leaves the bar. (Changes that did not start with a press on a
  // name, such as ⌘3, recentre at once.) The shift is clamped so the pill never touches the app name or the buttons at the right.
  let shift = $state(0);
  let recentring = $state(false);
  let anchor = null;             // { id, x0 }: the name pressed and where its left edge was
  let leaveTimer, peekTimer;
  const PEEK_DELAY = 120, PEEK_LEAVE = 250;
  function limits() {
    const r = navEl.getBoundingClientRect();
    const natural = r.left - shift;
    const brandRight = leftEl.lastElementChild?.getBoundingClientRect().right ?? 0;
    const rightLeft = rightEl.firstElementChild?.getBoundingClientRect().left ?? barEl.clientWidth;
    return [Math.min(0, brandRight + 14 - natural), Math.max(0, rightLeft - 14 - (natural + r.width))];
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
    anchor = { id, x0: navEl.querySelector(`[data-head="${id}"]`)?.getBoundingClientRect().left };
    if (anchor.x0 === undefined) anchor = null;
    openSection(id);
    // Same section again: nothing changes, so nothing will settle the anchor.
    tick().then(() => { anchor = null; });
  }
  $effect(() => {
    shown;                       // runs after the DOM shows the new section
    untrack(() => {
      if (!navEl) return;
      if (anchor) {
        const head = navEl.querySelector(`[data-head="${anchor.id}"]`);
        if (head) {
          const [lo, hi] = limits();
          recentring = false;
          shift = Math.min(Math.max(shift + anchor.x0 - head.getBoundingClientRect().left, lo), hi);
        }
        anchor = null;
      } else { recentring = true; shift = 0; }
    });
  });
  const pointerIn = () => clearTimeout(leaveTimer);
  const pointerOut = () => {
    clearTimeout(peekTimer); clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => { peek = null; recentring = true; shift = 0; }, PEEK_LEAVE);
  };

  // The tabs sit in the middle, so they fit when they are no wider than the bar minus twice the
  // wider side. Try icon + label, then label only, then icon only, and keep the first that fits (the section names always show; only the pages of the other sections fold).
  let mode = $state('full');
  let barEl = $state(), navEl = $state(), leftEl = $state(), rightEl = $state();
  const sideWidth = (el) => [...el.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0) + 14 * Math.max(0, el.children.length - 1);
  async function fit() {
    if (!barEl || !navEl) return;
    shift = 0; recentring = false;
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

  <nav class="tabs {mode}" class:recentring style:transform={shift ? `translateX(${shift}px)` : undefined} aria-label="Navigazzjoni" bind:this={navEl}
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
        {#if isOpen}
          <div class="kids">
            {#each sec.items as t (t.id)}
              <button type="button" class="tab item" aria-current={itemActive(t, app) ? 'page' : undefined}
                      title={t.key ? `${t.label} (${keys('⌘' + t.key)})` : t.label} aria-label={t.label} onclick={() => { peek = null; openPage(t); }}>
                <Icon name={t.icon} size={16} cls="ti" /><span class="lbl">{t.label}</span>
              </button>
            {/each}
          </div>
        {/if}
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
  /* A section: its name, and (while you are in it) its pages in a card next to the name. Layout changes at once;
     only opacity and a small slide are animated, so nothing is measured or re-flowed during the animation. */
  .sec { display: flex; align-items: center; border-radius: 7px; }
  .sec.open { background: var(--card); box-shadow: var(--shadow-sm); }
  .sec.open .head { color: var(--fg); font-weight: 600; }
  .head { cursor: pointer; }
  .head:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
  .kids { display: flex; align-items: center; gap: 2px; animation: kids-in .16s ease-out; }
  .kids::before { content: ''; align-self: stretch; width: 1px; margin: 4px 2px 4px 0; background: var(--line); flex-shrink: 0; }
  @keyframes kids-in { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .kids { animation: none; } .tabs.recentring { transition: none; } }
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
