<script>
  // Backend: Website and Screen (toolbar → Backend). Both talk to their API through backend/api.js; with no
  // address set they use sample data kept on this computer (DECISIONS 2026-12-07).
  import { app } from '../lib/app.svelte.js';
  import Website from './backend/Website.svelte';
  import Screen from './backend/Screen.svelte';
</script>

<div class="backend">
  {#if app.backendPart === 'screen'}<Screen />{:else}<Website />{/if}
</div>

<style>
  .backend { height: 100%; overflow: auto; padding: 20px 24px; }
</style>
