<script>
  // The Video tab's parts: Traskrittura (subtitles), Murtali (fireworks → Reel) and Awdjo (clean speech).
  // A segmented control that sits at the left of each part's own header row.
  import { app, openTool } from '../lib/app.svelte.js';

  const parts = [['traskrittura', 'Traskrittura'], ['murtali', 'Murtali'], ['awdjo', 'Awdjo']];
</script>

<div class="seg" role="tablist" aria-label="Video">
  {#each parts as [id, label] (id)}
    <button type="button" role="tab" aria-selected={app.tool === id} onclick={() => openTool(id)}>{label}</button>
  {/each}
</div>
