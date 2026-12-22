<script>
  import { untrack } from 'svelte';
  import { toast as sonner } from 'svelte-sonner';
  import { Toaster } from '$lib/components/ui/sonner/index.js';
  import { toasts, dismissToast, effectiveTheme } from '../lib/app.svelte.js';

  // The app's list of toasts is shown through Sonner. Errors stay until closed; the rest leave after a while.
  const shown = new Set();
  const KIND = { ok: sonner.success, warn: sonner.warning, error: sonner.error, info: sonner.info };

  $effect(() => {
    const ids = new Set(toasts.map((t) => t.id));
    for (const t of toasts) {
      if (shown.has(t.id)) continue;
      shown.add(t.id);
      untrack(() => (KIND[t.type] ?? sonner.info)(t.msg, {
        id: t.id,
        duration: t.type === 'error' ? Number.POSITIVE_INFINITY : t.action ? 10000 : 6000,
        action: t.action ? { label: t.action.label, onClick: () => { t.action.onClick(); dismissToast(t.id); } } : undefined,
        onDismiss: () => dismissToast(t.id),
        onAutoClose: () => dismissToast(t.id),
      }));
    }
    for (const id of shown) {
      if (!ids.has(id)) { shown.delete(id); sonner.dismiss(id); }
    }
  });
</script>

<Toaster position="bottom-center" closeButton theme={effectiveTheme()} />
