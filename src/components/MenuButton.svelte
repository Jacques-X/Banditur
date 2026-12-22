<script>
  // A button that opens a short list of actions (shadcn DropdownMenu).
  // items: [{ label, onclick, disabled?, danger?, hint? } | { sep: true }]
  import { onMount } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

  let { label, items = [], align = 'left', variant = 'outline', size = 'sm', title = undefined } = $props();
  let open = $state(false);
  let wrap = $state();

  // Only one menu is open at a time: opening one tells the others (the Export menu of the captions editor too).
  function changed(v) { open = v; if (v) window.dispatchEvent(new CustomEvent('banditur:menu-open', { detail: wrap })); }
  onMount(() => {
    const close = (e) => { if (e.detail !== wrap) open = false; };
    window.addEventListener('banditur:menu-open', close);
    return () => window.removeEventListener('banditur:menu-open', close);
  });
</script>

<span class="inline-flex" bind:this={wrap}>
  <DropdownMenu.Root {open} onOpenChange={changed}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button {...props} {variant} {size} {title}>{label}<ChevronDownIcon data-icon="inline-end" /></Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align={align === 'right' ? 'end' : 'start'} class="min-w-56 w-auto" portalProps={{ to: '#sc-portal' }}>
      {#each items as it, i (i)}
        {#if it.sep}<DropdownMenu.Separator />
        {:else}
          <DropdownMenu.Item variant={it.danger ? 'destructive' : 'default'} disabled={it.disabled} onSelect={() => it.onclick?.()}>
            <span class="flex-1 whitespace-nowrap">{it.label}</span>{#if it.hint}<DropdownMenu.Shortcut>{it.hint}</DropdownMenu.Shortcut>{/if}
          </DropdownMenu.Item>
        {/if}
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
</span>
