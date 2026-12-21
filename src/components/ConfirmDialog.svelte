<script>
  import { untrack } from 'svelte';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { holdModal } from './Modal.svelte';
  import { confirmState, answerConfirm } from '../lib/app.svelte.js';

  let yes = $state(null), no = $state(null);

  $effect(() => {
    if (!confirmState.open) return;
    const back = document.activeElement;
    const release = untrack(holdModal);
    return () => { release(); if (back?.isConnected) back.focus(); };
  });

  // A destructive question starts on "no", so Enter never deletes by accident.
  function initialFocus(e) {
    e.preventDefault();
    (confirmState.danger ? no : yes)?.focus();
  }
</script>

<!-- "No" closes the dialog itself (click, Enter or Space), so it answers through onOpenChange. -->
<AlertDialog.Root open={confirmState.open} onOpenChange={(o) => { if (!o) answerConfirm(false); }}>
  <AlertDialog.Content data-sc onOpenAutoFocus={initialFocus} onCloseAutoFocus={(e) => e.preventDefault()}
    onEscapeKeydown={(e) => { e.preventDefault(); e.stopPropagation(); answerConfirm(false); }}>
    <AlertDialog.Header>
      <AlertDialog.Title class="sr-only">{confirmState.yes}</AlertDialog.Title>
      <AlertDialog.Description class="text-foreground whitespace-pre-line">{confirmState.message}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel bind:ref={no}>{confirmState.no}</AlertDialog.Cancel>
      <AlertDialog.Action bind:ref={yes} variant={confirmState.danger ? 'destructive' : 'default'} onclick={() => answerConfirm(true)}>{confirmState.yes}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
