<script>
  import { Folder } from '@lucide/svelte';
  import * as Field from '$lib/components/ui/field/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { openDialog, baseName } from '../lib/tauri.js';

  /** A folder picker that shows the folder's name (full path on hover). */
  let { label, value = $bindable(''), placeholder = 'Agħżel folder…', note = '', error = '', id, onpick } = $props();

  async function pick() {
    const p = await openDialog({ directory: true, multiple: false });
    if (p) { value = p; onpick?.(p); }
  }
</script>

<div data-sc style="display: contents">
  <Field.Field data-invalid={error ? 'true' : undefined}>
    <Field.Label id="{id}-l">{label}</Field.Label>
    <Button variant="outline" class="h-10 w-full justify-start px-3 font-normal" aria-labelledby="{id}-l" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${id}-e` : undefined} title={value || ''} onclick={pick}>
      <Folder class="text-muted-foreground" />
      <span class="flex-1 truncate text-left {value ? '' : 'text-muted-foreground'}">{value ? baseName(value) : placeholder}</span>
      {#if note}<span class="text-muted-foreground font-mono text-xs">{note}</span>{/if}
      <span class="text-primary text-xs font-medium">{value ? 'Biddel' : 'Agħżel'}</span>
    </Button>
    {#if error}<Field.Error id="{id}-e">{error}</Field.Error>{/if}
  </Field.Field>
</div>
