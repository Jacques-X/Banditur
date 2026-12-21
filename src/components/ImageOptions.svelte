<script>
  // JPEG quality and maximum size (Ritratti).
  import { estimateMB } from '../views/ritratti/estimate.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  let { id, quality = $bindable(), maxDim = $bindable(), sizes } = $props();
  const estimate = $derived(estimateMB(quality, maxDim));
</script>

<div data-sc style="display: contents">
  <Field.Field>
    <div class="flex items-center justify-between">
      <Field.Label for={id}>Kwalità</Field.Label>
      <span class="text-muted-foreground font-mono text-sm">{quality}%</span>
    </div>
    <Slider {id} type="single" min={60} max={95} step={1} bind:value={quality} aria-label="Kwalità" />
    {#if estimate != null}<Field.Description title="Stima approssimattiva, mhux miżmuma">~{estimate} MB għal kull ritratt</Field.Description>{/if}
  </Field.Field>
  <Field.Field>
    <Field.Label title="Il-ġnub it-twil tar-ritratt, f’pixels">Daqs massimu (l-ġnub it-twil, px)</Field.Label>
    <ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="Daqs massimu (l-ġnub it-twil, px)" value={String(Number(maxDim))} onValueChange={(v) => { if (v !== undefined && v !== '') maxDim = Number(v); }}>
      {#each sizes as [v, l]}<ToggleGroup.Item value={String(v)} class="flex-1">{l}</ToggleGroup.Item>{/each}
    </ToggleGroup.Root>
  </Field.Field>
</div>
