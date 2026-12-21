<script>
  // Shown once per launch when a newer release (or a staged one) waits: the version and what changed
  // (the release's notes, from the tag message). "Aktar tard" leaves the dot on the Settings button.
  import Modal from './Modal.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { upd, startUpdate, closePrompt, busyNow } from '../lib/updates.svelte.js';
  import { noteLines, updateState, sizeText, piecesText } from '../lib/updates.js';
  import { UPD } from '../strings.js';

  const pending = $derived(updateState(upd.status) === 'pending');
  const lines = $derived(noteLines(upd.status?.notes));
  const size = $derived(sizeText(upd.status?.bytes));
  const busy = $derived(busyNow());
</script>

{#if upd.prompt && upd.status}
  <Modal title={UPD.prompt_title(upd.status.latest)} width={460} onclose={closePrompt}>
    <div class="flex flex-col gap-3 text-sm">
      <p class="text-muted-foreground">{UPD.versions(upd.status.current, upd.status.latest)}</p>
      {#if pending}
        <p>{UPD.prompt_pending}</p>
      {:else}
        <p class="text-muted-foreground">{UPD.notes}</p>
        {#if lines.length}
          <ul class="ml-4 max-h-[40vh] list-disc! overflow-auto">{#each lines as line}<li>{line}</li>{/each}</ul>
        {:else}
          <p class="text-muted-foreground">{UPD.prompt_no_notes}</p>
        {/if}
        <p class="text-muted-foreground">{piecesText(upd.status.pieces)}{size ? ` · ${UPD.size(size)}` : ''}</p>
      {/if}
      {#if busy}<p class="text-muted-foreground">{busy}</p>{/if}
    </div>
    {#snippet footer()}
      <Button variant="outline" onclick={closePrompt}>{UPD.prompt_later}</Button>
      <!-- svelte-ignore a11y_autofocus -->
      <Button autofocus disabled={!!busy} onclick={startUpdate}>{pending ? UPD.restart_now : UPD.update}</Button>
    {/snippet}
  </Modal>
{/if}
