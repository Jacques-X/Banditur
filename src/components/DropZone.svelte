<script>
  // Click-or-drop area for files. shadcn has no drop zone, so this is a button around its Empty parts.
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { cn } from '$lib/utils.js';

  /** `icon` is a lucide component. */
  let { icon: Icon, title, hint = '', over = false, disabled = false, class: klass = '', onclick } = $props();
</script>

<button type="button" {disabled} {onclick}
  class={cn('border-border hover:border-ring hover:bg-accent focus-visible:ring-ring flex w-full shrink-0 cursor-pointer rounded-xl border border-dashed outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50', over && 'border-primary bg-primary/10', klass)}>
  <Empty.Root class="border-0">
    <Empty.Header>
      <Empty.Media variant="icon"><Icon /></Empty.Media>
      <Empty.Title>{title}</Empty.Title>
      {#if hint}<Empty.Description>{hint}</Empty.Description>{/if}
    </Empty.Header>
  </Empty.Root>
</button>
