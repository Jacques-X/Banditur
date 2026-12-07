<script>
  // Shown once per launch when a newer release (or a staged one) waits: the version and what changed
  // (the release's notes, from the tag message). "Aktar tard" leaves the dot on the Settings button.
  import Modal from './Modal.svelte';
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
    <p class="muted small">{UPD.versions(upd.status.current, upd.status.latest)}</p>
    {#if pending}
      <p class="msg">{UPD.prompt_pending}</p>
    {:else}
      <p class="muted small">{UPD.notes}</p>
      {#if lines.length}
        <ul class="notes">{#each lines as line}<li>{line}</li>{/each}</ul>
      {:else}
        <p class="muted">{UPD.prompt_no_notes}</p>
      {/if}
      <p class="muted small">{piecesText(upd.status.pieces)}{size ? ` · ${UPD.size(size)}` : ''}</p>
    {/if}
    {#if busy}<p class="help">{busy}</p>{/if}
    {#snippet footer()}
      <button class="btn" type="button" onclick={closePrompt}>{UPD.prompt_later}</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button class="btn primary" type="button" autofocus disabled={!!busy} onclick={startUpdate}>{pending ? UPD.restart_now : UPD.update}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  .msg { font-size: 14px; line-height: 1.5; }
  .notes { margin: 4px 0 10px 18px; padding: 0; line-height: 1.5; font-size: 14px; max-height: 40vh; overflow: auto; }
</style>
