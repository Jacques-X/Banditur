// Debounce both snapshot creation and the write. A switch or close flushes the
// current document before its mutable state is replaced.
export function createAutosave({ capture, write, delay = 400, schedule = setTimeout, cancel = clearTimeout }) {
  let timer = null;
  function flush() {
    if (timer === null) return;
    cancel(timer);
    timer = null;
    const value = capture();
    if (value) write(value);
  }
  return {
    request() {
      if (timer !== null) cancel(timer);
      timer = schedule(flush, delay);
    },
    flush,
  };
}
