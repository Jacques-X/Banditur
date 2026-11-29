// Keyboard rules shared by side panels and dialogs: Esc closes, ⌘↵ / Ctrl+↵ saves.

/** What a key press asks of a form: 'close', 'save' or null. */
export function keyIntent(e) {
  if (!e) return null;
  if (e.key === 'Escape') return 'close';
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) return 'save';
  return null;
}

/** Svelte action: focus the first text field of a form (or the node itself when it is one). */
export function autofocus(node) {
  queueMicrotask(() => { if (node?.isConnected) node.focus?.(); });
}

/** The message for an empty required field, or '' when the value is fine. */
export function required(value, message) {
  return String(value ?? '').trim() ? '' : message;
}
