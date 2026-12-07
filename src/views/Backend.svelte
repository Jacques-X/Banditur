<script>
  // Backend: Website and Screen. Empty placeholders for now (2026-12-07); the toolbar's Backend section opens them.
  import { app } from '../lib/app.svelte.js';
  import { SECTIONS } from '../lib/nav-sections.js';

  const pages = SECTIONS.find((s) => s.id === 'backend').items;
  const page = $derived(pages.find((p) => p.id === app.backendPart) ?? pages[0]);
</script>

<div class="empty">
  <strong>{page.label}</strong>
  <p class="muted">Dalwaqt vojt: din il-paġna għad trid tinbena.</p>
</div>
