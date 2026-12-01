// Which operating system the app runs on, and everything the interface words or does differently per OS:
// the shortcut modifier (⌘ ↔ Ctrl), its labels, the file manager's name. Pure and dependency-free, so the
// vanilla modules (subtitle editor, timeline) and the node tests can import it. The reactive state is in
// platform.svelte.js, which loads `app_platform` once at start-up and calls setOS().

let os = 'macos';

/** 'macos' | 'windows' | 'linux' from the core's `app_platform` answer; anything unknown (old core) is macOS. */
export function parsePlatform(info) {
  const o = String(info?.os ?? '').toLowerCase();
  if (o === 'windows' || o === 'linux' || o === 'macos') return o;
  const id = String(info?.id ?? '').toLowerCase();
  if (id.startsWith('windows')) return 'windows';
  if (id.startsWith('linux')) return 'linux';
  return 'macos';
}

export const setOS = (value) => { os = parsePlatform({ os: value }); };
export const getOS = () => os;
export const isWindows = () => os === 'windows';
export const isMac = () => os === 'macos';

/**
 * Is the shortcut modifier held? ⌘ on a Mac (Ctrl stays accepted there, as it always was), Ctrl elsewhere
 * (the Windows key is never a modifier of ours).
 */
export const modKey = (e) => !!e && (isMac() ? !!(e.metaKey || e.ctrlKey) : !!e.ctrlKey);

/** The modifier as it is written before a key: "⌘" or "Ctrl+". */
export const modLabel = () => (isMac() ? '⌘' : 'Ctrl+');

/**
 * Write a shortcut for this OS. Texts are authored with Mac symbols (⌘, ⇧⌘, ⌘↵) and this swaps them on
 * Windows: "⌘Z" → "Ctrl+Z", "⇧⌘Z" → "Ctrl+Shift+Z", "⌘," → "Ctrl+,". Mac text is returned as it is.
 */
export function keys(text) {
  const s = String(text ?? '');
  if (isMac() || !s.includes('⌘')) return s;
  return s.replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+');
}

/** "Finder" ↔ "Explorer": the name of the OS file manager. */
export const fileManager = () => (isWindows() ? 'Explorer' : 'Finder');

/** The wording of "show in the file manager" (Maltese: fil-Finder / fl-Explorer). */
export const revealLabel = () => (isWindows() ? 'Uri fl-Explorer' : 'Uri fil-Finder');
export const inFileManager = () => (isWindows() ? 'fl-Explorer' : 'fil-Finder');

/** "dan il-Mac" ↔ "dan il-kompjuter" (for "fuq ...", "minn ..."). */
export const computer = () => (isMac() ? 'dan il-Mac' : 'dan il-kompjuter');

/** Set `data-os` on <html> (CSS: `[data-os=windows]`). */
export function applyOS(doc = globalThis.document) {
  if (doc?.documentElement) doc.documentElement.dataset.os = os;
}
