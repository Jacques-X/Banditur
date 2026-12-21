<script module>
  // How many dialogs are open — global shortcuts are ignored while any is.
  let openCount = 0;
  export const anyModalOpen = () => openCount > 0;
  /** For dialogs not built on Modal: count one as open; call the result when it closes. */
  export const holdModal = () => { openCount++; return () => { openCount--; }; };
</script>

<script>
  import { onMount } from 'svelte';
  import XIcon from '@lucide/svelte/icons/x';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';

  /** Close with Esc, the × or a click on the backdrop; focus stays inside and returns afterwards. */
  let { title = '', width = 520, onclose, children, footer, dismissable = true } = $props();
  let box = $state(null);

  onMount(() => {
    openCount++;
    const back = document.activeElement;
    return () => {
      openCount--;
      if (back?.isConnected) back.focus();
    };
  });

  function initialFocus(e) {
    e.preventDefault();
    (box?.querySelector('[autofocus], input, select, textarea, button:not([disabled]):not([data-dialog-x])') || box)?.focus();
  }
  // The owner decides when the dialog goes away (it may refuse while busy), so bits-ui never closes it itself.
  function dismiss(e) { e.preventDefault(); if (dismissable) onclose?.(); }
</script>

<Dialog.Root open={true}>
  <Dialog.Content bind:ref={box} showCloseButton={false} aria-label={title || undefined} data-sc
    class="flex max-h-[calc(100vh-48px)] flex-col gap-0 p-0 sm:max-w-none" style="width: min({width}px, calc(100vw - 32px))"
    onOpenAutoFocus={initialFocus} onCloseAutoFocus={(e) => e.preventDefault()}
    onEscapeKeydown={(e) => { e.stopPropagation(); dismiss(e); }} onInteractOutside={dismiss}>
    {#if title}
      <Dialog.Header class="flex-row items-center gap-2 px-4 pt-4">
        <Dialog.Title class="flex-1 text-base font-semibold">{title}</Dialog.Title>
        {#if dismissable}<Button variant="ghost" size="icon-sm" data-dialog-x aria-label="Agħlaq" onclick={() => onclose?.()}><XIcon /></Button>{/if}
      </Dialog.Header>
    {/if}
    <div class="min-h-0 overflow-auto p-4">{@render children?.()}</div>
    {#if footer}<div class="bg-muted/50 flex justify-end gap-2 rounded-b-xl border-t p-4" data-sc>{@render footer()}</div>{/if}
  </Dialog.Content>
</Dialog.Root>
