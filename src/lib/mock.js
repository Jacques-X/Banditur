// Dev-only sample data so every screen can be opened in a plain browser:
//   npm run dev → http://127.0.0.1:5173/?mock
// Never imported by the production build (see main.js).

import mockIcon from './mock-assets/icon.png';
import { setMock } from './tauri.js';

const delay = ms => new Promise(r => setTimeout(r, ms));


// ── Tauri commands + events ────────────────────────────────────────────────
const listeners = new Map();
const emit = (ev, payload) => (listeners.get(ev) || []).forEach(h => h({ payload }));

const packs = [
  { id: 'kumitat', name: 'Pack tal-kumitat', version: 3, watermarks: [
    { id: 'fotografu-1', name: 'Fotografu 1', portrait: true, landscape: true },
    { id: 'fotografu-2', name: 'Fotografu 2', portrait: true, landscape: true },
  ] },
];

function overlayDataUrl() {
  const c = document.createElement('canvas');
  c.width = 1080; c.height = 1350;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(31,44,69,0.92)'; g.fillRect(0, 1050, 1080, 300);
  g.fillRect(0, 0, 1080, 130);
  g.fillStyle = '#C9A34E'; g.fillRect(0, 130, 1080, 6); g.fillRect(0, 1044, 1080, 6);
  return c.toDataURL('image/png');
}

async function invoke(cmd, args) {
  await delay(60);
  switch (cmd) {
    case 'list_media_files': return Array.from({ length: 24 }, (_, i) => `${args?.path}${String(args?.path).includes('\\') ? '\\' : '/'}DSC0${100 + i}.${i % 2 ? 'JPG' : 'ARW'}`);
    case 'cancel_photo_job': mockScan.cancel = true; return null;
    case 'scan_photos': return fakeScan(args);
    case 'photo_preview': return `${args.path.startsWith('/mock-photo/') ? args.path : mockPhotoPath(args.path)}?big`;
    case 'photo_cache_info': return { bytes: mockCacheBytes, files: mockCacheBytes ? 260 : 0, limit: 1073741824 };
    case 'photo_cache_clear': { const b = mockCacheBytes; mockCacheBytes = 0; return b; }
    case 'cull_load': return mockCull.get(args?.dir) || '';
    case 'cull_save': mockCull.set(args?.dir, args?.json); return null;
    case 'album_overlay_get': return mockAlbum.set ? '/mock-overlay/overlay.png' : null;
    case 'album_overlay_set': mockAlbum.set = true; return '/mock-overlay/overlay.png';
    case 'album_overlay_clear': mockAlbum.set = false; return null;
    case 'save_post_image': console.info('[mock] save_post_image', args?.byteLength ?? args?.length, 'bytes'); return null;
    case 'list_watermark_packs': return packs;
    case 'preload_transcribe': return null;
    case 'app_platform': return mockPlatform;
    case 'engine_capabilities':
      if (mockQuery.has('nocaps')) throw new Error('Ma hemmx engine installat');
      return { asr: mockWin ? 'ct2' : 'mlx', device: mockWin ? (mockQuery.get('device') || 'cuda') : 'metal', awdjo: !mockQuery.has('noawdjo'), matte: !mockQuery.has('nomatte') };
    case 'allow_folder': console.info('[mock] allow_folder', args?.path); return null;
    case 'components_status': return { dir: mockWin ? 'C:\\Users\\jacques\\AppData\\Local\\app.banditur.desktop\\components' : '~/Library/Application Support/app.banditur.desktop/components', installed: { engine: 3, model: 1, ui: '5' }, engine: 'installed', model: 'installed', coreApi: 16, ui: '5', uiBad: [] };
    case 'interface_ready': return null;
    case 'reload_interface': return '5';
    case 'update_status': return mockUpdateStatus();
    case 'update_install': return fakeInstall();
    case 'update_restart': console.info(mockWin ? '[mock] the app would quit, run the installer and reopen' : '[mock] the app would quit, swap in the new app and reopen'); return null;
    case 'update_clear_result': mockUpdate.lastResult = null; return null;
    case 'model_status': return mockModelStatus();
    case 'model_download': return fakeModelDownload(args?.id);
    case 'model_remove': mockModels[args?.id].installed = false; return null;
    case 'list_post_templates': return [{ id: 'awguri', name: 'Awguri', zones: [{ id: 'z1', label: 'Isem', x: 80, y: 1090, w: 920, h: 120, maxSize: 96, minSize: 40, case: 'upper', color: '#FFFFFF' }, { id: 'z2', label: 'Linja 2', x: 80, y: 1220, w: 920, h: 70, maxSize: 44, minSize: 24, color: '#C9A34E', optional: true }] }];
    case 'get_post_template_overlay': return overlayDataUrl();
    case 'process_images': return fakeRun('done', { processed: 212, failed: 2, duplicates: 0, output_dir: args.outputDir, elapsed_ms: 9000 });
    case 'convert_raw_batch': return fakeRun('raw-done', { converted: 96, skipped: 2, output_dir: args.outputDir, elapsed_ms: 4000 });
    case 'yt_download': return fakeYt(args);
    case 'yt_warm': return null;
    case 'yt_search': return /^xejn/i.test(args?.query || '') ? [] : mockSongs(args?.query || '', args?.limit ?? 5);
    case 'process_video': fakeTranscribe(args?.requestId); return args?.requestId || 'req-mock';
    case 'cancel_transcribe': return null;
    case 'file_fingerprint': return { size: 1_200_000, mtimeMs: 1_700_000_000_000 };
    case 'fireworks_fingerprint': return { size: 4_200_000_000, mtimeMs: 1_700_000_000_000 };
    case 'analyse_fireworks': fakeAnalyse(args?.requestId); return null;
    case 'fireworks_thumbs': setTimeout(() => emit('fireworks-update', { type: 'done', files: (args?.times || []).map(() => null), id: args?.requestId }), 150); return null;
    case 'render_fireworks': fakeFireworksRender(args); return null;
    case 'cancel_fireworks': return null;
    case 'make_matte': fakeMatte(args); return null;
    case 'awdjo_taken': return (args?.paths || []).map((p) => mockAwdjo.taken.has(unwp(p)));
    case 'awdjo_run': fakeAwdjo(args); return null;
    case 'cutout_run': fakeCutout(args); return null;
    case 'cancel_cutout': mockCutout.cancel = true; return null;
    case 'cancel_awdjo': mockAwdjo.cancel = true; return null;
    case 'footage_run': fakeFootage(args); return null;
    case 'cancel_footage': mockFootage.cancel = true; return null;
    case 'footage_expand': return (args?.paths || []).flatMap((p) => (/\.[A-Za-z0-9]{2,4}$/.test(p) ? [p] : mockFootageFiles.map(wp)));
    case 'footage_save': return (args?.files || []).map((f) => `${args.dir}/${args.base} - ${f.label}.fcpxml`);
    case 'reveal_in_finder': console.info('[mock] reveal', args?.path); return null;
    case 'audio_peaks': return { rate: 50, peaks: Array.from({ length: 1100 }, (_, i) => Math.round(Math.abs(Math.sin(i / 9) * Math.cos(i / 31)) * 200 + 20)) };
    default: console.info('[mock] invoke', cmd, args); return null;
  }
}

// Updates from GitHub releases: 2.4.1 waits (interface + engine; `?core` adds the app, which asks to restart;
// `?offline` shows the failed check) until the fake install has run.
const mockUpdate = { done: false, staged: false, lastResult: null };
const mockQuery = new URLSearchParams(location.search);
// Mac-style sample paths become Windows paths under `?platform=windows` (C:\Users\…), and back for lookups.
const wp = (p) => (mockQuery.get('platform') === 'windows' && typeof p === 'string' && p.startsWith('/Users/') ? `C:${p.replace(/\//g, '\\')}` : p);
const unwp = (p) => String(p).replace(/^[A-Za-z]:/, '').replace(/\\/g, '/');
function mockUpdateStatus() {
  const core = mockQuery.has('core');
  const waiting = !mockUpdate.done && !mockUpdate.staged;
  const offline = mockQuery.has('offline');
  return {
    configured: true, current: mockUpdate.done ? '2.4.1' : '2.4.0', latest: offline ? null : '2.4.1',
    notes: offline ? '' : 'Ritratti: cull, dawl u kuntrast, album cover.\nL-aġġornamenti jinżlu minn GitHub.',
    available: waiting && !offline, pieces: { ui: true, core, engine: false }, bytes: core ? 61_000_000 : 3_000_000,
    pending: mockUpdate.staged, busy: false, fetchError: offline ? 'Ma stajtx nilħaq GitHub. Iċċekkja l-internet.' : null, lastResult: mockUpdate.lastResult,
  };
}
async function fakeInstall() {
  const core = mockQuery.has('core');
  for (const piece of core ? ['ui', 'core'] : ['ui']) {
    for (let pct = 0; pct <= 100; pct += 25) { await delay(150); emit('update://progress', { piece, pct }); }
  }
  if (core) mockUpdate.staged = true; else mockUpdate.done = true;
  return { restart: core, ui: true };
}

// The models: the Maltese one starts downloaded (`?maltese=missing` starts without it); Awdjo's follows `?awdjo=ready`.
// `?platform=windows` pretends to be the Windows build (ids, paths, words); `?noawdjo`, `?nomatte`, `?nocaps` and
// `?device=cpu` change what engine_capabilities answers.
const mockWin = mockQuery.get('platform') === 'windows';
const mockPlatform = mockWin ? { id: 'windows-x86_64', os: 'windows' } : { id: 'macos-aarch64', os: 'macos' };
const MID = mockWin ? { tx: 'maltese-whisper-ct2', aw: 'nemotron-reuse-onnx' } : { tx: 'maltese-whisper', aw: 'nemotron-reuse' };
const mockModels = {
  [MID.tx]: { installed: mockQuery.get('maltese') !== 'missing', bytes: 877_326_958, label: 'Maltese model', elsewhere: mockQuery.get('maltese') === 'local' },
  [MID.aw]: { installed: mockQuery.get('awdjo') === 'ready', bytes: 38_600_000, label: 'Awdjo model', elsewhere: false },
};
function mockModelStatus() {
  return Object.entries(mockModels).map(([id, m]) => ({
    id, label: m.label, installed: m.installed, bytes: m.installed ? m.bytes : 0, published: true,
    elsewhere: m.elsewhere && !m.installed, dir: mockWin ? `C:\\Users\\jacques\\AppData\\Local\\app.banditur.desktop\\models\\${id}` : `~/Library/Application Support/app.banditur.desktop/models/${id}`,
  }));
}
async function fakeModelDownload(id) {
  for (let i = 0; i <= 100; i += 10) { await delay(120); emit('model-download', { id, type: 'progress', value: i }); }
  mockModels[id].installed = true;
  emit('model-download', { id, type: 'done' });
}

// Ritratti culling: 24 photos, two bursts (3 and 2 photos), two blurry ones, two dark ones; thumbnails are drawn SVGs.
const mockScan = { cancel: false };
// Album cover: the overlay starts set (a 1080 × 1080 frame with a clear middle); Settings can remove and choose it again.
const mockAlbum = { set: true };
function mockAlbumOverlay() {
  const c = document.createElement('canvas');
  c.width = 1080; c.height = 1080;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(31,44,69,0.9)';
  g.fillRect(0, 0, 1080, 90); g.fillRect(0, 0, 90, 1080); g.fillRect(990, 0, 90, 1080); g.fillRect(0, 700, 1080, 380);
  g.fillStyle = '#C9A34E'; g.fillRect(90, 90, 900, 6); g.fillRect(90, 694, 900, 6);
  return c.toDataURL('image/png');
}
// Two events on the day the mock photos were taken (2023-11-14), so the cover's title and date have something to pick from.
function seedMockCalendar() {
  try {
    const key = 'banditur_calendar', db = JSON.parse(localStorage.getItem(key) || 'null') || { version: 1, events: [] };
    if (db.events.some((e) => String(e.id).startsWith('mock-cover'))) return;
    const profile = localStorage.getItem('banditur_profile_id') || 'main';
    const base = { profile_id: profile, allDay: false, label: '', location: '', description: '', repeat: null, revision: 0, created_at: '2023-11-01T00:00:00Z', updated_at: '2023-11-01T00:00:00Z' };
    db.events.push({ ...base, id: 'mock-cover-1', title: 'Purċissjoni ta’ San Ġorġ', start: '2023-11-14T18:00', end: '2023-11-14T20:00' });
    db.events.push({ ...base, id: 'mock-cover-2', title: 'Quddiesa tal-Festa', start: '2023-11-14T09:30', end: '2023-11-14T10:30' });
    localStorage.setItem(key, JSON.stringify(db));
  } catch { /* storage unavailable */ }
}
const mockCull = new Map();
const mockPhotoPath = (p) => `/mock-photo/${(String(p).match(/(\d+)\.[A-Za-z]+$/)?.[1] || '100') - 100}`;
const mockHex = (n) => n.toString(16).padStart(16, '0');
let mockCacheBytes = 48_000_000;
async function fakeScan({ inputDir, source, jobId }) {
  mockScan.cancel = false;
  const ext = source === 'jpg' ? 'JPG' : 'ARW';
  const mask = (1n << 64n) - 1n;
  const dupOf = { 4: 3, 5: 3, 11: 10 };
  const blurry = new Set([7, 15]), dark = new Set([18, 19]);
  const big = Number(mockQuery.get('photos')) || 0; // ?mock&photos=10000: a big folder for the windowed grid
  const total = big || 24;
  let count = 0;
  for (let i = 0; i < total; i++) {
    if (!big || i % 200 === 0) await delay(big ? 5 : 45);
    if (mockScan.cancel) { emit('photo-scan-done', { id: jobId, count, cancelled: true }); return null; }
    const base = dupOf[i] ?? i;
    const hash = ((BigInt(base + 1) * 0x9e3779b97f4a7c15n) & mask) ^ (dupOf[i] ? 1n << BigInt(i) : 0n);
    const hashV = ((BigInt(base + 1) * 0xc2b2ae3d27d4eb4fn) & mask) ^ (dupOf[i] ? 1n << BigInt(i + 8) : 0n);
    const portrait = i % 5 === 2;
    emit('photo-scan', { id: jobId, i, total, item: {
      name: `DSC0${100 + i}.${ext}`, path: `${inputDir}${inputDir.includes('\\') ? '\\' : '/'}DSC0${100 + i}.${ext}`, hash: mockHex(hash), hash_v: mockHex(hashV),
      sharp: blurry.has(i) ? 8 + i : dupOf[i] ? 120 + i * 9 : 160 + (i * 37) % 140, median: dark.has(i) ? 35 + i : 105 + (i * 13) % 40,
      w: portrait ? 4000 : 6000, h: portrait ? 6000 : 4000, taken: 1_700_000_000 + (dupOf[i] ? (base * 600) + (i - base) : i * 600),
      size: 8_000_000 + i * 1000, mtime: 1_700_000_000 + i, thumb: `/mock-photo/${i}`,
    } });
    count++;
  }
  emit('photo-scan-done', { id: jobId, count, cancelled: false });
  return null;
}
/** A coloured picture standing in for photo N (dark for the dark ones); `big` makes it larger. */
function mockPhotoSvg(n, big) {
  const hue = (n * 47) % 360, dark = n === 18 || n === 19;
  const w = big ? 1200 : 360, h = big ? 800 : 240;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 360 240"><rect width="360" height="240" fill="hsl(${hue} 45% ${dark ? 14 : 46}%)"/><circle cx="${90 + (n % 5) * 40}" cy="110" r="60" fill="hsl(${(hue + 40) % 360} 55% ${dark ? 24 : 62}%)"/><rect x="0" y="180" width="360" height="60" fill="hsl(${hue} 30% ${dark ? 9 : 30}%)"/><text x="12" y="34" font-family="sans-serif" font-size="22" fill="#fff" opacity=".85">${100 + n}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

async function fakeRun(doneEvent, payload) {
  for (let i = 1; i <= 20; i++) {
    await delay(150);
    emit('progress', { fraction: i / 20 });
    emit('log', { tag: i === 14 ? 'error' : 'ok', msg: i === 14 ? `✕ DSC_01${i}.jpg — il-fajl huwa bil-ħsara` : `✓ DSC_01${String(i).padStart(2, '0')}.jpg` });
  }
  emit(doneEvent, payload);
}
/** Five search hits for any query (a query starting with "xejn" finds nothing). No thumbnails: the screen shows its grey box. */
function mockSongs(query, limit) {
  const base = [['Għanja tal-Festa', 'Banda San Ġorġ', 214], ['Marċ funebri', 'Banda Re Mannarino', 187], ['L-Innu Malti (live)', 'TVM Malta', 96], ['Serenata tal-Għajnsielem', 'Kor Santa Marija', 251], ['Marċ tal-Poplu', 'Banda Għaqda Mużikali', 305]];
  return base.slice(0, limit).map(([title, channel, duration_s], i) => ({ id: `mock${i}abcdefg`, title: i ? title : `${title} · ${query}`, channel, duration_s, thumbnail: '', url: `https://www.youtube.com/watch?v=mock${i}abcdefg` }));
}
async function fakeYt({ format }) {
  for (let i = 0; i <= 100; i += 10) { await delay(200); emit('yt-update', { type: 'progress', value: i, format }); }
  emit('yt-update', { type: 'converting', format });
  await delay(400);
  emit('yt-update', { type: 'done', title: 'Marċ funebri — banda', path: '/Users/x/Downloads/marc.mp3' });
}
let matteUrl = '';
/** One grey + alpha cut-out (an ellipse standing in for the speaker) used for every frame of the mock matte. */
function mockMatteUrl() {
  if (matteUrl) return matteUrl;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.beginPath(); g.ellipse(128, 150, 54, 96, 0, 0, Math.PI * 2); g.fill();
  return (matteUrl = c.toDataURL('image/png'));
}
async function fakeMatte({ ranges = [], requestId }) {
  const fps = 12;
  const frames = [];
  for (const [a, b] of ranges) for (let i = Math.floor(a * fps); i <= Math.ceil(b * fps); i++) frames.push(i);
  for (let v = 20; v <= 100; v += 40) { await delay(200); emit('fireworks-update', { type: 'progress', value: v, id: requestId }); }
  emit('fireworks-update', { type: 'done', dir: '/mock-matte', video: '/mock-matte/matte.mp4', fps, frames, id: requestId });
}
async function fakeTranscribe(id) {
  const text = "Il-lejla nifirħu flimkien mal-Kumitat tal-Festa għall-festa ta' Santa Katarina. Il-purċissjoni toħroġ fis-sebgħa u nofs, u wara l-banda fil-pjazza. Grazzi lil kull min għen.";
  for (let i = 0; i <= 100; i += 20) { await delay(250); emit('transcribe-update', { type: 'progress', value: i || -1, id }); }
  let t = 0.2;
  const words = text.split(' ').map((w, i) => { const s = t; t += 0.32 + (w.length * 0.03); return { word: w, start: s, end: t - 0.05, probability: i === 1 || i === 17 ? 0.4 : 0.95 }; });
  emit('transcribe-update', { type: 'done', all_words: words, srt_path: '/tmp/x.srt', peaks: [], peaks_rate: 50, id });
}

// A 6-minute show with 9 displays, deterministic: [start s, length s, strength 0-1].
const FW_SHOW = [[22, 14, 0.7], [58, 9, 0.5], [95, 20, 0.95], [140, 6, 0.4], [171, 16, 0.8], [215, 12, 0.6], [250, 8, 0.45], [288, 18, 0.9], [330, 10, 0.55]];
function fwCurves(duration = 360) {
  const n = duration * 10;
  const rms = new Array(n), transient = new Array(n), low = new Array(n), light = new Array(n).fill(0);
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) { rms[i] = 20 + rnd() * 15; transient[i] = rnd() * 12; low[i] = 30 + rnd() * 20; }
  for (const [t0, len, k] of FW_SHOW) {
    for (let j = 0; j < len * 10; j++) {
      const i = Math.round((t0 + 3) * 10) + j;
      if (i >= n) break;
      const fade = Math.exp(-j / (len * 5));
      const crack = rnd() < 0.5 ? 1 : 0.35;
      transient[i] = Math.round(Math.min(255, (60 + 195 * k) * fade * crack + rnd() * 20));
      low[i] = Math.round(Math.min(255, 90 + 140 * k * fade));
      rms[i] = Math.round(Math.min(255, 110 + 120 * k * fade));
    }
  }
  // light: flashes just before the sound of each display (the sound arrives ~2-3 s late)
  for (const [t0, len, k] of FW_SHOW) {
    for (let j = 0; j < len * 10; j += 2) {
      const i = Math.round((t0 + 0.5) * 10) + j;
      if (i < n && rnd() < 0.7) light[i] = Math.round(Math.min(255, 90 + 165 * k * rnd()));
    }
  }
  // wind on the microphone: loud and impulsive, but nothing lights up
  for (const t0 of [44, 120, 200, 270]) for (let j = 0; j < 20; j++) { transient[t0 * 10 + j] = 200 + Math.round(rnd() * 55); low[t0 * 10 + j] = 220; rms[t0 * 10 + j] = 200; }
  const peaks = Array.from({ length: duration * 50 }, (_, i) => Math.min(255, Math.round(rms[Math.min(n - 1, i / 5 | 0)] * (0.4 + 0.6 * rnd()))));
  return { rms, transient, low, light, peaks };
}
async function fakeAnalyse(id) {
  emit('fireworks-update', { type: 'status', message: 'Qed naqra l-ħoss…', id });
  for (let i = 0; i <= 100; i += 25) { await delay(200); emit('fireworks-update', { type: 'progress', value: i, id }); }
  emit('fireworks-update', { type: 'done', duration: 360, fps: 30, width: 1920, height: 1080, rate: 10, peaks_rate: 50, ...fwCurves(), id });
}
async function fakeFireworksRender(args) {
  const id = args?.requestId;
  for (let i = 0; i <= 100; i += 20) { await delay(250); emit('fireworks-update', { type: 'progress', value: i, id }); }
  emit('fireworks-update', { type: 'done', path: args?.job?.output, id });
}

// Awdjo: the model starts missing (?awdjo=ready starts with it); a file named *fail* fails, *nosound* has no sound.
const mockAwdjo = { cancel: false, taken: new Set(['/Users/jacques/Movies/festa/A001 (nadif).mov']) };
async function fakeAwdjo(args) {
  const id = args?.requestId, { path, output } = args?.job || {};
  mockAwdjo.cancel = false;
  emit('awdjo-update', { type: 'status', message: 'Qed naqra l-ħoss…', id });
  await delay(200);
  emit('awdjo-update', { type: 'status', message: 'Qed innaddaf il-ħoss (kanal 1/2)…', id });
  for (let i = 5; i <= 90; i += 5) {
    await delay(150);
    if (mockAwdjo.cancel) { emit('awdjo-update', { type: 'cancelled', id }); return; }
    if (/nosound/.test(path)) { emit('awdjo-update', { type: 'error', message: "Dan il-fajl m'għandux ħoss.", id }); return; }
    if (/fail/.test(path) && i >= 40) { emit('awdjo-update', { type: 'error', message: 'Ma stajtx nikteb il-fajl ġdid: Disk full', id }); return; }
    emit('awdjo-update', { type: 'progress', value: i, id });
  }
  emit('awdjo-update', { type: 'status', message: 'Qed nikteb il-fajl ġdid…', id });
  await delay(300);
  emit('awdjo-update', { type: 'progress', value: 100, id });
  emit('awdjo-update', { type: 'done', path: output, rate: 48000, channels: 2, seconds: 74, id });
}

// Ordna: a folder drop gives a small shoot (a main camera in two files, a secondary camera, a drone and a phone clip);
// a file named *fail* cannot be read; sync finds the sound for every second clip (the rest stay on their time stamps).
const mockFootage = { cancel: false };
const mockFootageFiles = ['A001.mp4', 'A002.mp4', 'B001.mov', 'B002.mov', 'B003.mov', 'DJI_0001.mp4', 'IMG_0100.mov'].map((n) => `/Users/jacques/Movies/festa/${n}`);
const MOCK_T0 = 1_796_637_600; // 2026-12-07 10:00 UTC
const mockSpec = {
  A: { start: 0, dur: 1200, w: 1920, h: 1080, fps: 25, codec: 'h264' },
  B: { start: 300, dur: 90, w: 3840, h: 2160, fps: 30, codec: 'hevc' },
  DJI: { start: 7000, dur: 40, w: 2720, h: 1530, fps: 50, codec: 'h264' },
  IMG: { start: 9000, dur: 25, w: 1080, h: 1920, fps: 30, codec: 'hevc' },
};
function mockClip(path) {
  const name = String(path).split(/[\\/]/).pop();
  if (/fail/.test(name)) return { path, error: 'Dan mhux video li nista naqra.' };
  const m = /^([A-Za-z]+)_?0*(\d+)/.exec(name) || [];
  const spec = mockSpec[m[1]] || mockSpec.IMG;
  const n = +m[2] || 1;
  const second = m[1] === 'A' ? (n - 1) * spec.dur / 2 : m[1] === 'B' ? (n - 1) * 400 : 0;
  const dur = m[1] === 'A' ? spec.dur / 2 : m[1] === 'B' ? spec.dur - (n - 1) * 20 : spec.dur;
  return { path, duration: dur, start: MOCK_T0 + spec.start + second + (m[1] === 'B' ? 2.4 : 0), start_source: 'metadata', width: spec.w, height: spec.h, fps: spec.fps, codec: spec.codec, audio: true, model: '' };
}
async function fakeFootage(args) {
  const id = args?.requestId, job = args?.job || {};
  mockFootage.cancel = false;
  const items = job.op === 'probe' ? job.paths : job.clips;
  for (let i = 1; i <= items.length; i++) {
    await delay(job.op === 'probe' ? 90 : 450);
    if (mockFootage.cancel) { emit('footage-update', { type: 'cancelled', id }); return; }
    emit('footage-update', { type: 'progress', value: Math.round((i / items.length) * 100), id });
  }
  if (job.op === 'probe') emit('footage-update', { type: 'done', op: 'probe', clips: job.paths.map(mockClip), id });
  else emit('footage-update', { type: 'done', op: 'sync', pipeline: 'audio-index-1', results: job.clips.map(c => {
    const sample = mockClip(c.path);
    const offset = sample.start - mockClip(job.main[0].path).start - 2.4;
    return offset >= 0 && offset < 1200 && !c.path.includes('B003')
      ? { id: c.id, offset, confidence: 31.5, method: 'audio' }
      : { id: c.id, confidence: 0, method: 'unmatched' };
  }), id });
}

// Isfond: a preview answers with the sample photo itself; a file named *fail* fails, *plain* has no clear backdrop.
const mockCutout = { cancel: false };
async function fakeCutout(args) {
  const id = args?.requestId, { path, output, dust } = args?.job || {};
  mockCutout.cancel = false;
  emit('cutout-update', { type: 'status', message: 'Qed naqra r-ritratt…', id });
  for (let i = 20; i <= 90; i += 35) {
    await delay(120);
    if (mockCutout.cancel) { emit('cutout-update', { type: 'cancelled', id }); return; }
    emit('cutout-update', { type: 'progress', value: i, id });
  }
  if (/fail/.test(path)) { emit('cutout-update', { type: 'error', message: 'Ma stajtx nikteb il-fajl ġdid: Disk full', id }); return; }
  emit('cutout-update', { type: 'progress', value: 100, id });
  emit('cutout-update', { type: 'done', path: output || mockIcon, width: 1200, height: 800, dust: !/plain/.test(path) && dust > 0, id });
}

export function installMock() {
  seedMockCalendar();
  setMock({
    invoke,
    listen: async (ev, h) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(h);
      return () => listeners.set(ev, listeners.get(ev).filter(x => x !== h));
    },
    openDialog: async opts => {
      if (opts?.directory) return wp(opts?.title === 'Ordna' ? '/Users/jacques/Movies/festa' : '/Users/jacques/Pictures/Purċissjoni 2026');
      if (opts?.filters?.some(f => f.name === 'Video / Ordna')) return mockFootageFiles.map(wp);
      if (opts?.filters?.some(f => f.name === 'Video / Awdjo')) return ['/Users/jacques/Movies/festa/A001.mov', '/Users/jacques/Movies/festa/B002.mp4', '/Users/jacques/Movies/festa/fail-C003.mxf', '/Users/jacques/Movies/festa/nosound-D004.mkv'].map(wp);
      if (opts?.filters?.some(f => f.name === 'Ritratti (Isfond)')) return ['/Users/jacques/Pictures/Kanoli/kanolu-1.jpg', '/Users/jacques/Pictures/Kanoli/kanolu-2-plain.jpg', '/Users/jacques/Pictures/Kanoli/fail-3.jpg'].map(wp);
      // Photo pickers get the app icon (bundled with the mock), so image flows can run in the preview.
      if (opts?.filters?.some(f => f.extensions?.includes('jpg'))) return opts.multiple ? [mockIcon, mockIcon] : mockIcon;
      return wp('/Users/jacques/Movies/festa-2026-intervista.mp4');
    },
    saveDialog: async () => wp('/Users/jacques/Desktop/out.jpg'),
    // Traskrittura at ?mock: a sample video next to the page (/mock-festa.mp4, when one is served) and a drawn person-shaped matte
    fileSrc: path => {
      const p = String(path);
      if (p === mockIcon) return p;
      if (p.startsWith('/mock-overlay/')) return mockAlbumOverlay();
      if (p.startsWith('/mock-photo/')) return mockPhotoSvg(+p.slice(12).split('?')[0] || 0, p.includes('?big'));
      if (p.startsWith('/mock-matte/')) return mockMatteUrl();
      if (p.endsWith('festa-2026-intervista.mp4')) return '/mock-festa.mp4';
      return '';
    },
  });
}
