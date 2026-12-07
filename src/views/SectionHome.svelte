<script>
  // A section's home page (a click on Soċjali or Studio in the toolbar): one card for each page of the section.
  import Icon from '../components/Icon.svelte';
  import { app, openPage } from '../lib/app.svelte.js';
  import { SECTIONS } from '../lib/nav-sections.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { keys } from '../lib/platform.js';

  const section = $derived(SECTIONS.find((s) => s.id === app.section) ?? SECTIONS[0]);
  const items = $derived(section.items.filter((i) => i.id !== 'awdjo' || awdjoOk()));
</script>

<div class="sh scroll">
  <header>
    <h1>{section.label}</h1>
    <p class="muted">{section.blurb}</p>
  </header>
  <div class="cards">
    {#each items as t (t.id)}
      <button type="button" class="card tile" onclick={() => openPage(t)}>
        <span class="ico"><Icon name={t.icon} size={22} /></span>
        <strong>{t.label}</strong>
        <span class="muted small">{t.desc}</span>
        {#if t.key}<kbd>{keys('⌘' + t.key)}</kbd>{/if}
      </button>
    {/each}
  </div>
</div>

<style>
  .sh { padding: 32px 28px; max-width: 980px; width: 100%; margin: 0 auto; }
  header { margin-bottom: 20px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  header p { margin: 0; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  .tile { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 16px; text-align: left; cursor: pointer; }
  .tile:hover { border-color: var(--line-strong); }
  .tile:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .ico { width: 36px; height: 36px; border-radius: 9px; display: grid; place-items: center; background: var(--track); color: var(--fg); margin-bottom: 4px; }
  .tile strong { font-size: 15px; }
  kbd { position: absolute; top: 12px; right: 12px; }
</style>
