<script>
  // The sidebar: Home and Kalendarju at the top, then the groups Admin, Video and Photo (lib/nav-sections.js), search
  // and Settings at the bottom. ⌘B (or the button) hides it completely, like the Claude app; a group's name folds it.
  import Icon from './Icon.svelte';
  import { app, ls, openTool, openPage, openSettings, toggleSidebar } from '../lib/app.svelte.js';
  import { TOP, GROUPS, itemActive, activeGroup } from '../lib/nav-sections.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { keys, isMac } from '../lib/platform.js';
  import { upd } from '../lib/updates.svelte.js';
  import { needsAttention } from '../lib/updates.js';

  const drag = isMac() ? '' : undefined;   // data-tauri-drag-region only with the overlay title bar

  // A dot on the Settings button while commits wait on GitHub or an update was built but not installed.
  const update = $derived(needsAttention(upd.status) && !upd.running);

  const groups = $derived(GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'awdjo' || awdjoOk()) })));
  const here = $derived(activeGroup(app));

  // Folded groups are remembered. Opening a page inside a folded group unfolds it.
  let folded = $state(new Set((ls.json('banditur_nav_folded', []) || []).filter((x) => typeof x === 'string')));
  const save = () => ls.set('banditur_nav_folded', JSON.stringify([...folded]));
  function toggle(id) {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id); else next.add(id);
    folded = next; save();
  }
  $effect(() => {
    if (here && folded.has(here)) { const next = new Set(folded); next.delete(here); folded = next; save(); }
  });

  const tip = (t) => (t.key ? `${t.label} (${keys('⌘' + t.key)}): ${t.desc}` : `${t.label}: ${t.desc}`);
</script>

<aside class="side" class:hidden={!app.sidebar} inert={!app.sidebar} aria-label="Navigazzjoni">
  <div class="inner">
    <div class="head" data-tauri-drag-region={drag}>
      <div class="lights" data-tauri-drag-region={drag} aria-hidden="true"></div>
      <span class="brand" data-tauri-drag-region={drag}><span class="swatch" aria-hidden="true">B</span><span class="truncate">Banditur</span></span>
      <button class="icon-btn" type="button" title="Aħbi l-sidebar ({keys('⌘B')})" aria-label="Aħbi l-sidebar" onclick={toggleSidebar}><Icon name="panel" size={17} /></button>
    </div>

    <button class="find" type="button" title="Mur fejn trid ({keys('⌘K')})" aria-label="Mur fejn trid ({keys('⌘K')})" onclick={() => (app.palette = true)}>
      <Icon name="search" size={14} /><span>Fittex</span><kbd>{keys('⌘K')}</kbd>
    </button>

    <nav class="list">
      <button type="button" class="row" aria-current={app.view === 'home' ? 'page' : undefined} title="Home ({keys('⌘0')})" onclick={() => openTool(null)}>
        <Icon name="home" size={16} /><span class="lbl">Home</span>
      </button>
      {#each TOP as t (t.id)}
        <button type="button" class="row" aria-current={itemActive(t, app) ? 'page' : undefined} title={tip(t)} onclick={() => openPage(t)}>
          <Icon name={t.icon} size={16} /><span class="lbl">{t.label}</span>
        </button>
      {/each}

      {#each groups as g (g.id)}
        {@const open = !folded.has(g.id)}
        <div class="group">
          <button type="button" class="ghead" aria-expanded={open} onclick={() => toggle(g.id)}>
            <Icon name="chevronRight" size={12} cls="chev" /><span>{g.label}</span>
          </button>
          {#if open}
            {#each g.items as t (t.id)}
              <button type="button" class="row sub" aria-current={itemActive(t, app) ? 'page' : undefined} title={tip(t)} onclick={() => openPage(t)}>
                <Icon name={t.icon} size={16} /><span class="lbl">{t.label}</span>
              </button>
            {/each}
          {/if}
        </div>
      {/each}
    </nav>

    <div class="foot">
      <button type="button" class="row" aria-current={app.view === 'settings' ? 'page' : undefined}
              title={update ? `Settings (${keys('⌘,')}): hemm aġġornament li jistenna` : `Settings (${keys('⌘,')})`}
              aria-label={update ? `Settings (${keys('⌘,')}): hemm aġġornament` : `Settings (${keys('⌘,')})`} onclick={() => openSettings()}>
        <span class="gear"><Icon name="sliders" size={16} />{#if update}<span class="updot" aria-hidden="true"></span>{/if}</span><span class="lbl">Settings</span>
      </button>
    </div>
  </div>
</aside>

{#if !app.sidebar}
  <button class="reveal" class:mac={isMac()} type="button" title="Uri l-sidebar ({keys('⌘B')})" aria-label="Uri l-sidebar" onclick={toggleSidebar}><Icon name="panel" size={17} /></button>
{/if}

<style>
  .side { width: 232px; flex-shrink: 0; overflow: hidden; background: var(--bar); border-right: 1px solid var(--line); transition: width .2s ease, border-color .2s ease; }
  .side.hidden { width: 0; border-right-color: transparent; }
  .inner { width: 232px; height: 100%; display: flex; flex-direction: column; padding: 0 10px 10px; box-sizing: border-box; }
  .head { height: 52px; flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
  .lights { width: 64px; align-self: stretch; margin-left: -2px; }
  :global(:root[data-os="windows"]) .lights { display: none; }
  .brand { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; color: var(--fg); font-weight: 600; padding-left: 4px; }
  .swatch { width: 20px; height: 20px; border-radius: 5px; background: var(--accent-fill); color: var(--on-accent); font-size: 11px; font-weight: 700; display: grid; place-items: center; flex-shrink: 0; }
  .icon-btn, .reveal { width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); display: grid; place-items: center; flex-shrink: 0; cursor: pointer; }
  .icon-btn:hover, .reveal:hover { background: var(--track); color: var(--fg); }
  /* With the sidebar hidden, its button floats at the top left (right of the traffic lights on a Mac). */
  .reveal { position: fixed; top: 11px; left: 12px; z-index: 30; }
  .reveal.mac { left: 78px; }
  .find { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 9px; margin-bottom: 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--muted); cursor: pointer; text-align: left; }
  .find:hover { color: var(--fg); border-color: var(--line-strong); }
  .find span { flex: 1; }
  .list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; }
  .row, .ghead { flex-shrink: 0; }
  .row { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); text-align: left; white-space: nowrap; cursor: pointer; }
  .row.sub { padding-left: 14px; }
  .row :global(svg) { flex-shrink: 0; }
  .row:hover { background: color-mix(in srgb, var(--fg) 7%, transparent); color: var(--fg); }
  .row[aria-current="page"] { background: var(--card); color: var(--fg); font-weight: 600; box-shadow: var(--shadow-sm), inset 3px 0 0 var(--accent); }
  :global(:root[data-theme="dark"]) .row[aria-current="page"] { background: #3A3631; }
  .group { display: flex; flex-direction: column; gap: 1px; margin-top: 12px; }
  .ghead { display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border: 0; background: transparent; color: var(--muted); font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; text-align: left; }
  .ghead:hover { color: var(--fg); }
  .ghead :global(.chev) { transition: transform .15s ease; }
  .ghead[aria-expanded="true"] :global(.chev) { transform: rotate(90deg); }
  .foot { padding-top: 8px; border-top: 1px solid var(--line); }
  .gear { position: relative; display: grid; place-items: center; }
  .updot { position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: 4px; background: var(--accent); border: 1.5px solid var(--bar, var(--card)); }
  @media (prefers-reduced-motion: reduce) { .side, .ghead :global(.chev) { transition: none; } }
</style>
