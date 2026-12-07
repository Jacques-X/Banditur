// Brand guide data (Soċjali → Brand guide): the committee's logos, colours, fonts, formats, tone, do/don't
// and a LUT folder. Pure (no Svelte, no storage), tested in brand.test.mjs; the screen is views/Brand.svelte.
//
// Files are never copied into the app: each logo, template, font and the LUT folder holds a pasted Google Drive
// share link (DECISIONS.md 2026-12-07). The app has no Drive access, so it only opens the link and, for a file shared
// as "anyone with the link", tries Drive's own thumbnail.

export const STORAGE_PREFIX = 'banditur_brand:';
export const storageKey = (profileId) => `${STORAGE_PREFIX}${profileId}`;

const MAX = { logos: 24, colours: 24, fonts: 12, sizes: 24, templates: 24, examples: 20, dos: 20, donts: 20 };
const text = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const long = (v) => String(v ?? '').trim().slice(0, 4000);

/** An https Google Drive / Docs link, or ''. Anything else (other hosts, http, scripts) is dropped. */
export function driveLink(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password) return '';
  if (!['drive.google.com', 'docs.google.com'].includes(u.hostname)) return '';
  return u.href;
}

/** The file id inside a Drive file link (`/file/d/<id>/…` or `?id=<id>`), or ''. Folders have none. */
export function driveFileId(link) {
  const u = driveLink(link);
  if (!u) return '';
  const m = new URL(u).pathname.match(/\/d\/([\w-]{10,})/);
  return m ? m[1] : new URL(u).searchParams.get('id')?.match(/^[\w-]{10,}$/)?.[0] ?? '';
}
export const isDriveFolder = (link) => /\/folders\//.test(driveLink(link));
/** Drive's own thumbnail for a file shared as "anyone with the link"; '' for a folder or a bad link. */
export function thumbnailUrl(link, width = 320) {
  const id = driveFileId(link);
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w${Math.min(Math.max(Math.round(width) || 320, 64), 1200)}` : '';
}

/** '#abc' / 'ABCDEF' → '#AABBCC'; '' when it is not a colour. */
export function normHex(v) {
  let s = String(v ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = [...s].map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/i.test(s) ? `#${s.toUpperCase()}` : '';
}
export function rgbOf(hex) {
  const h = normHex(hex);
  if (!h) return null;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}
/** Black or white, whichever reads better on `hex` (for the swatch label). */
export function readableOn(hex) {
  const c = rgbOf(hex);
  if (!c) return '#1C1D20';
  const [r, g, b] = c.map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1C1D20' : '#FFFFFF';
}

let counter = 0;
export const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Placeholders until the real brand arrives (README → Brand guide). Colours are the app's own. */
export function defaults() {
  return {
    version: 1,
    logos: [
      { id: 'logo-colour', label: 'Logo bil-kulur', url: '', note: 'Ħalli spazju madwar il-logo daqs l-għoli tal-ittra ewlenija.' },
      { id: 'logo-white', label: 'Logo abjad', url: '', note: 'Fuq sfond skur jew ritratt.' },
      { id: 'logo-dark', label: 'Logo iswed', url: '', note: 'Fuq sfond ċar.' },
      { id: 'logo-icon', label: 'Ikona biss', url: '', note: 'Profil u favicon; mhux iżgħar minn 48 px.' },
    ],
    colours: [
      { id: 'c-main', name: 'Ewlieni', hex: '#830026', use: 'Titli, buttuni, il-kulur tal-marka' },
      { id: 'c-dark', name: 'Skur', hex: '#1C1D20', use: 'Test fuq sfond ċar' },
      { id: 'c-light', name: 'Ċar', hex: '#F7F8FA', use: 'Sfond tal-posts' },
      { id: 'c-gold', name: 'Deheb', hex: '#B7791F', use: 'Aċċent għal avviżi u ċifri' },
    ],
    fonts: [
      { id: 'f-title', name: 'Inter', weights: 'Bold 700', use: 'Titli u ismijiet', url: '' },
      { id: 'f-body', name: 'Inter', weights: 'Regular 400, Medium 500', use: 'Test u captions', url: '' },
    ],
    sizes: [
      { id: 's-post', name: 'Post', w: 1080, h: 1350, use: 'Feed (4:5)' },
      { id: 's-square', name: 'Kwadru', w: 1080, h: 1080, use: 'Feed (1:1)' },
      { id: 's-story', name: 'Story / Reel', w: 1080, h: 1920, use: '9:16, żomm it-test ’il bogħod mit-truf' },
      { id: 's-link', name: 'Link / Facebook', w: 1200, h: 630, use: 'Preview ta’ link' },
      { id: 's-thumb', name: 'Thumbnail YouTube', w: 1280, h: 720, use: '16:9' },
    ],
    templates: [],
    lut: { label: 'Folder tal-LUTs', url: '', note: 'Il-LUTs tal-marka (.cube), folder wieħed minn Drive.' },
    tone: {
      voice: 'Sħiħ u mill-qalb, bil-Malti. Aħna l-banda: nitkellmu f’isem il-membri kollha.',
      rules: 'Bidu b’ħaġa waħda ċara (x’qed jiġri, meta, fejn). Mhux aktar minn żewġ emojis. Id-data u l-ħin dejjem miktuba bl-għaqal.',
      hashtags: '',
    },
    examples: [],
    dos: ['Uża l-kuluri u l-fonts mil-lista.', 'Ħalli spazju madwar il-logo.', 'Ikteb l-ismijiet tal-persuni u tal-postijiet sewwa.'],
    donts: ['Tiġbdux il-logo jew tbiddlu l-proporzjonijiet.', 'Tpoġġix test ċar fuq ritratt ċar.', 'Tużax kuluri barra l-lista.'],
  };
}

const cleanList = (v, max, clean) => (Array.isArray(v) ? v : []).slice(0, max).map(clean).filter(Boolean);
const idOf = (x) => text(x?.id, 40) || newId();

/** Anything stored (or typed) becomes a complete, valid guide; damaged parts fall back to the defaults. */
export function clean(raw) {
  const d = defaults();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const pick = (k, c) => (Array.isArray(raw[k]) ? cleanList(raw[k], MAX[k], c) : d[k]);
  const str = (v) => { const t = text(v, 300); return t || null; };
  return {
    version: 1,
    logos: pick('logos', (x) => (x && text(x.label) ? { id: idOf(x), label: text(x.label), url: driveLink(x.url), note: text(x.note, 300) } : null)),
    colours: pick('colours', (x) => (x && normHex(x.hex) ? { id: idOf(x), name: text(x.name, 60) || normHex(x.hex), hex: normHex(x.hex), use: text(x.use, 200) } : null)),
    fonts: pick('fonts', (x) => (x && text(x.name, 80) ? { id: idOf(x), name: text(x.name, 80), weights: text(x.weights, 120), use: text(x.use, 200), url: driveLink(x.url) } : null)),
    sizes: pick('sizes', (x) => {
      const w = Math.round(Number(x?.w)), h = Math.round(Number(x?.h));
      return x && text(x.name) && w > 0 && h > 0 && w <= 20000 && h <= 20000 ? { id: idOf(x), name: text(x.name, 60), w, h, use: text(x.use, 200) } : null;
    }),
    templates: pick('templates', (x) => (x && text(x.label) ? { id: idOf(x), label: text(x.label), url: driveLink(x.url), note: text(x.note, 300) } : null)),
    lut: raw.lut && typeof raw.lut === 'object'
      ? { label: text(raw.lut.label, 80) || d.lut.label, url: driveLink(raw.lut.url), note: text(raw.lut.note, 300) }
      : d.lut,
    tone: raw.tone && typeof raw.tone === 'object'
      ? { voice: long(raw.tone.voice), rules: long(raw.tone.rules), hashtags: text(raw.tone.hashtags, 500) }
      : d.tone,
    examples: pick('examples', (x) => str(typeof x === 'string' ? x : x?.text)),
    dos: pick('dos', (x) => str(x)),
    donts: pick('donts', (x) => str(x)),
  };
}

/** Parse stored JSON text; empty, damaged or foreign data gives the defaults. */
export function parse(json) {
  try { return clean(JSON.parse(json || 'null')); } catch { return defaults(); }
}

/** "1080 × 1350" and its simplest ratio ("4:5"). */
export function sizeLabel(s) { return `${s.w} × ${s.h}`; }
export function ratioOf(s) {
  const g = (a, b) => (b ? g(b, a % b) : a);
  const d = g(s.w, s.h);
  const w = s.w / d, h = s.h / d;
  return w > 40 || h > 40 ? (s.w / s.h).toFixed(2) : `${w}:${h}`;
}

/** Campaign colours from Kalendarju, one per campaign with a colour (read-only here; edited in Kalendarju). */
export function campaignColours(campaigns) {
  return (Array.isArray(campaigns) ? campaigns : [])
    .map((c) => ({ id: c.id, name: text(c.name, 80), hex: normHex(c.color) }))
    .filter((c) => c.hex && c.name);
}
