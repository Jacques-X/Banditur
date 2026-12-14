// Paths for both separators. Everything the interface splits, joins or shows goes through here: a path
// from the native side uses "\" on Windows and "/" on a Mac, and a path typed or dropped may use either.
// Pure (the separator comes from platform.js unless a path already shows one).
import { isWindows } from './platform.js';

const SEP = /[\\/]/;
const TRAIL = /[\\/]+$/;

/** The separator to write with: the one the path itself uses, else the platform's. */
export function sepOf(p) {
  const s = String(p ?? '');
  if (s.includes('\\') && !s.includes('/')) return '\\';
  if (s.includes('/') && !s.includes('\\')) return '/';
  return isWindows() ? '\\' : '/';
}

/** Last part: "/a/b/clip.mp4" and "C:\\a\\clip.mp4" → "clip.mp4"; a trailing separator is ignored. */
export const basename = (p) => String(p ?? '').replace(TRAIL, '').split(SEP).pop() || '';

/** Everything before the last part: "C:\\a\\b\\x.mp4" → "C:\\a\\b"; "" when there is no folder; the root stays a root. */
export function dirname(p) {
  const s = String(p ?? '').replace(TRAIL, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  if (i < 0) return '';
  if (i === 0) return s[0];                       // "/clip.mp4" → "/"
  if (/^[A-Za-z]:$/.test(s.slice(0, i))) return s.slice(0, i + 1); // "C:\\clip.mp4" → "C:\\"
  return s.slice(0, i);
}

/** Join parts with the separator of the first part that shows one (else the platform's); no doubled separators. */
export function join(...parts) {
  const list = parts.map((x) => String(x ?? '')).filter((x) => x !== '');
  if (!list.length) return '';
  const sep = sepOf(list.find((x) => SEP.test(x)) ?? '');
  let out = list[0];
  for (const x of list.slice(1)) {
    const part = x.replace(/^[\\/]+/, '');
    if (part) out = (SEP.test(out.slice(-1)) ? out : out + sep) + part;
  }
  return out;
}

/** The name without its extension: "a/clip.final.mp4" → "clip.final". */
export const stem = (p) => basename(p).replace(/\.[^.]+$/, '');

/** The extension in lower case without the dot: "a/CLIP.MP4" → "mp4"; "" when there is none. */
export const ext = (p) => { const m = /\.([^.\\/]+)$/.exec(basename(p)); return m ? m[1].toLowerCase() : ''; };

/** The parent folder's own name: "/a/Shoot/IMG.jpg" → "Shoot". */
export const parentName = (p) => basename(dirname(p));

/** A file:// URL for a path ("/a/b c.mp4" → "file:///a/b%20c.mp4", "C:\\a\\b.mp4" → "file:///C:/a/b.mp4"). */
export function fileUrl(p) {
  const s = String(p ?? '').replace(/\\/g, '/');
  const path = s.startsWith('/') ? s : '/' + s;
  return 'file://' + path.split('/').map((part) => (/^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join('/');
}
