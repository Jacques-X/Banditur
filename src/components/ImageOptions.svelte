<script>
  // JPEG quality and maximum size (Ritratti).
  import { estimateMB } from '../views/ritratti/estimate.js';
  let { id, quality = $bindable(), maxDim = $bindable(), sizes } = $props();
  const estimate = $derived(estimateMB(quality, maxDim));
</script>

<div class="field">
  <label class="label lrow" for={id}>Kwalità <span class="spacer"></span><span class="mono muted">{quality}%</span></label>
  <input {id} type="range" min="60" max="95" bind:value={quality} />
  {#if estimate != null}<p class="muted small" title="Stima approssimattiva, mhux miżmuma">~{estimate} MB għal kull ritratt</p>{/if}
</div>
<div class="field">
  <span class="label" title="Il-ġnub it-twil tar-ritratt, f’pixels">Daqs massimu (l-ġnub it-twil, px)</span>
  <div class="seg" role="group" aria-label="Daqs massimu (l-ġnub it-twil, px)">
    {#each sizes as [v, l]}<button type="button" aria-pressed={Number(maxDim) === v} onclick={() => (maxDim = v)}>{l}</button>{/each}
  </div>
</div>

<style>
  .lrow { display: flex; align-items: center; gap: 8px; }
</style>
