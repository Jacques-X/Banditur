// Ordna (Studio → Ordna): the pure rules. The screen is views/Ordna.svelte, the measuring is sidecar/footage.py.
// Camera bins determine Main and Secondary. The combined timeline and B-roll are separate FCPXML 1.9 files.

import { basename, stem, ext, fileUrl } from '../../lib/paths.js';

export const VIDEO_EXT = ['mov', 'mp4', 'm4v', 'mxf', 'mkv', 'avi', 'mts', 'm2ts', 'mpg', 'mpeg', 'webm', '3gp'];
export const ROLES = ['main', 'secondary', 'broll'];
/** Clips of the main camera closer than this (s) are one continuous take (cameras split files at 4 GB). */
export const MAIN_GAP = 4;
/** A clip starting up to this long (s) outside the main camera's recording still counts as shot at the same time (clock drift). */
export const SPAN_SLACK = 120;
/** A clip must lie at least this much (share of its own length) inside the main recording to be Secondary. */
export const MIN_OVERLAP = 0.5;
export const PIPELINE = 'audio-index-1';
/** Main clips whose time stamps put them this close (s) to the end of the clip before are placed exactly after it. */
export const SNAP = 1.5;

export const isVideo = (p) => VIDEO_EXT.includes(ext(p));

/** Paths → the video files among them, without repeats, in the order given. */
export function videoPaths(paths) {
  const seen = new Set();
  const out = [];
  for (const p of paths ?? []) {
    const k = String(p);
    if (isVideo(k) && !isProxy(k) && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}

/** Sony cards keep a small proxy of every clip (PRIVATE/M4ROOT/SUB/C0001S03.MP4): a copy of the clip that is not footage. */
export const isProxy = (p) => /[\\/]M4ROOT[\\/]SUB[\\/]/i.test(String(p)) || /^C\d{4}S\d{2}\.[A-Za-z0-9]+$/i.test(basename(String(p)));

/** A text for a bug report: engine answers and decisions per clip (names, not contents). */
export function report(clips) {
  const t0 = Math.min(...clips.filter((c) => !c.error && c.role === 'main').map((c) => c.start), Infinity);
  const f = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '-');
  const lines = clips.map((c) => c.error
    ? `${c.name}\tERROR\t${c.error}`
    : [c.name, c.role + (c.manual ? '*' : c.auto ? '+' : ''), `start ${f(c.start - (Number.isFinite(t0) ? t0 : 0))}s (${c.startSource})`, `${f(c.duration)}s`,
        `${c.width}x${c.height}@${f(c.fps, 2)} ${c.codec}`, c.audio ? 'audio' : 'no-audio', c.model || '-', c.detail || '-',
        c.binId ? `bin ${c.binId}` : '-', `adjust ${f(c.frameAdjustment || 0, 4)}s`,
        c.sync ? `sync ${c.sync.method} offset ${f(c.sync.offset, 4)}s best ${f(c.sync.confidence)}` : (c.tried ? 'tried, no sync' : 'sync -')].join('\t'));
  return `Ordna report [${PIPELINE}] (${clips.length} clips; * set by hand, + found by sound)\n${lines.join('\n')}`;
}

/** A probe result from the engine → a clip; one with an `error` becomes { path, error }. */
export function clipFrom(raw, id) {
  if (!raw || raw.error) return { id, path: raw?.path ?? '', name: basename(raw?.path ?? ''), error: raw?.error ?? 'error' };
  return {
    id, path: raw.path, name: basename(raw.path),
    duration: Number(raw.duration) || 0, start: Number(raw.start) || 0, startSource: raw.start_source === 'metadata' ? 'metadata' : 'file',
    width: raw.width | 0, height: raw.height | 0, fps: Number(raw.fps) || 25, codec: raw.codec || '', audio: !!raw.audio, model: raw.model || '', detail: raw.detail || '', timecode: raw.timecode || '',
    role: 'broll', binId: null, sync: null,
  };
}

/** What identifies one camera: the file-name letters (C0001 → "C", IMG_1 → "IMG_"), picture format, codec, model (with
 *  the serial number when a Sony sidecar gives it) and the stream details (profile, pixel format, sound format): two Sony
 *  cameras both name their clips C0001 and may both shoot 4K 25p. */
export function signature(c) {
  const letters = /^[A-Za-z_]+/.exec(stem(c.path))?.[0].toUpperCase() ?? '';
  return [letters, `${c.width}x${c.height}`, Math.round(c.fps * 100) / 100, c.codec, c.model, c.detail ?? ''].join('|');
}

const endOf = (c) => c.start + c.duration;

/** The longest recording made of one camera's clips that follow each other (gap ≤ MAIN_GAP): [clips], or []. */
export function longestChain(clips, gap = MAIN_GAP) {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  let best = [], run = [], runLen = 0, bestLen = 0, end = -Infinity;
  for (const c of sorted) {
    if (run.length && c.start - end > gap) { run = []; runLen = 0; }
    run.push(c); runLen += c.duration; end = Math.max(end, endOf(c));
    if (runLen > bestLen) { best = [...run]; bestLen = runLen; }
  }
  return best;
}

/** Sets every clip's role: the camera with the longest continuous recording is Main; clips of another camera that were
 *  shot while Main was recording are Secondary; everything else (also the main camera's own loose clips) is B-roll.
 *  Returns the ids of the clips that were set (unreadable files stay out). */
export function classify(clips) {
  const ok = clips.filter((c) => !c.error);
  const bySig = new Map();
  for (const c of ok) { const k = signature(c); bySig.set(k, [...(bySig.get(k) ?? []), c]); }
  let chain = [], mainSig = null;
  for (const [k, group] of bySig) {
    const ch = longestChain(group);
    const total = ch.reduce((n, c) => n + c.duration, 0);
    if (total > chain.reduce((n, c) => n + c.duration, 0)) { chain = ch; mainSig = k; }
  }
  const mainIds = new Set(chain.map((c) => c.id));
  const from = chain.length ? Math.min(...chain.map((c) => c.start)) - SPAN_SLACK : 0;
  const to = chain.length ? Math.max(...chain.map(endOf)) + SPAN_SLACK : 0;
  for (const c of ok) {
    if (c.manual || c.auto || c.binId) continue;
    if (mainIds.has(c.id)) { c.role = 'main'; c.sync = null; continue; }   // the user's choice, or a clip found by its sound, stays when more footage is added
    c.sync = null;
    const inside = Math.min(endOf(c), to) - Math.max(c.start, from);
    c.role = chain.length && signature(c) !== mainSig && inside >= c.duration * MIN_OVERLAP ? 'secondary' : 'broll';
  }
  return ok.map((c) => c.id);
}

/** No audio match means no timeline position. */
export function offsetOf(c) {
  return c.sync?.method === 'audio' && Number.isFinite(c.sync.offset)
    ? c.sync.offset + (c.frameAdjustment || 0) : null;
}

/** Where each Main clip sits (s from the first one's start): its time stamp, except that a clip starting within SNAP of
 *  the end of the one before it follows it exactly (time stamps are whole seconds; a camera's file splits must not overlap). */
export function mainPlacement(main) {
  const sorted = [...main].sort((a, b) => a.start - b.start);
  const at = new Map();
  let end = null;
  for (const c of sorted) {
    const raw = c.start - sorted[0].start;
    const here = end !== null && Math.abs(raw - end) <= SNAP ? end : raw;
    at.set(c.id, here);
    end = here + c.duration;
  }
  return at;
}

/** The sync job for the engine: Main clips where they sit, the Secondary clips that have no answer yet, and the B-roll
 *  clips of other cameras that were not tried (a camera whose clock is hours off lands in B-roll by its time stamp;
 *  if its sound is found in Main it becomes Secondary). */
export function syncJob(clips) {
  const main = clips.filter((c) => !c.error && c.role === 'main').sort((a, b) => a.start - b.start);
  if (!main.length) return null;
  const mainSig = main[0].binId ?? signature(main[0]);
  const todo = clips.filter((c) => !c.error && c.role === 'secondary' && c.audio && !c.sync);
  const maybe = clips.filter((c) => c.role === 'broll' && c.audio && !c.error && !c.tried && !c.manual && (c.binId ?? signature(c)) !== mainSig);
  if (!(todo.length || maybe.length) || !main.some((m) => m.audio)) return null;
  const place = mainPlacement(main);
  const item = (c) => ({ id: c.id, path: c.path, duration: c.duration, camera: c.binId ?? signature(c) });
  return {
    op: 'sync', pipeline: PIPELINE,
    main: main.filter((m) => m.audio).map((m) => ({ path: m.path, offset: place.get(m.id) })),
    clips: [...todo.map(item), ...maybe.map(item)],
  };
}

/** Stores the engine's answers on the clips (by id). */
export function applySync(clips, results) {
  const byId = new Map(clips.map((c) => [c.id, c]));
  for (const r of results ?? []) {
    const c = byId.get(r.id);
    const matched = r.method === 'audio' && Number.isFinite(r.offset);
    if (c && c.role === 'broll') {   // an other camera's B-roll clip that was searched for in Main's sound
      c.tried = true;
      if (matched) { c.role = 'secondary'; c.auto = true; } else continue;
    }
    if (c) c.sync = {
      method: matched ? 'audio' : 'unmatched', offset: matched ? r.offset : null,
      confidence: Number.isFinite(r.confidence) ? r.confidence : 0,
    };
  }
}

/** Numbered camera filenames provide a review hint only. Never change an audio position. */
export function orderWarnings(clips) {
  const groups = new Map(), warnings = new Set();
  for (const c of clips) {
    if (c.role !== 'secondary' || offsetOf(c) === null || !c.binId) continue;
    const match = /^(.*?)([0-9]+)$/.exec(stem(c.path));
    if (!match) continue;
    const key = JSON.stringify([c.binId, match[1]]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ c, number: Number(match[2]) });
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.number - b.number);
    for (let i = 1; i < group.length; i++) {
      const prev = group[i - 1], curr = group[i];
      if (prev.number < curr.number && offsetOf(prev.c) > offsetOf(curr.c)) {
        warnings.add(prev.c.id);
        warnings.add(curr.c.id);
      }
    }
  }
  return warnings;
}

/** Clear placements derived from a reference that has changed, preserving assignments. */
export function invalidateSync(clips) {
  for (const c of clips) {
    c.sync = null;
    c.tried = false;
    c.frameAdjustment = 0;
    if (c.auto && !c.manual) { c.role = 'broll'; c.auto = false; }
  }
  return clips;
}

/** Retry all or selected clips without changing their camera or explicit role. */
export function retrySync(clips, ids) {
  const selected = ids == null ? null : new Set(ids);
  for (const c of clips) if (!selected || selected.has(c.id)) {
    c.sync = null;
    c.tried = false;
    c.frameAdjustment = 0;
  }
  return clips;
}

/** Apply a signed frame adjustment on the sequence frame grid. */
export function adjustFrames(clip, frames, fps) {
  const rate = frameRate(fps || clip.fps || 25);
  clip.frameAdjustment = (clip.frameAdjustment || 0) + Math.trunc(frames) * rate.den / rate.num;
  return clip;
}

/** Suggest groups by metadata. Existing explicit bin assignments are never changed. */
export function autoGroup(clips, bins = []) {
  const groups = new Map(), used = new Set(), lastEnd = new Map();
  function remember(c) {
    const key = signature(c);
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(c.binId);
    used.add(c.binId);
    lastEnd.set(c.binId, Math.max(lastEnd.get(c.binId) ?? -Infinity, endOf(c)));
  }
  for (const c of clips) if (!c.error && c.binId) remember(c);
  let next = 1;
  for (const c of clips.filter(c => !c.error && !c.binId).sort((a,b) => a.start - b.start)) {
    const candidates = [...(groups.get(signature(c)) ?? [])];
    let id = candidates.find(id => lastEnd.get(id) <= c.start + SNAP);
    if (!id) id = bins.find(b => !used.has(b.id))?.id;
    if (!id) {
      while (bins.some(b => b.id === `auto-${next}`)) next++;
      id = `auto-${next++}`;
      bins.push({ id, name: `Kamera ${bins.length + 1}` });
    }
    c.binId = id;
    remember(c);
  }
  return bins;
}

/** Flag overlaps within a bin. Track only the furthest end to avoid quadratic work on large imports. */
export function overlappingMetadata(clips) {
  const pairs = [], latest = new Map();
  const ok = clips.filter((c) => !c.error && c.role !== 'broll').sort((a, b) => a.start - b.start);
  for (const c of ok) {
    const key = c.binId ?? signature(c);
    const prev = latest.get(key);
    if (prev && endOf(prev) - c.start > SNAP) pairs.push([prev.id, c.id]);
    if (!prev || endOf(c) > endOf(prev)) latest.set(key, c);
  }
  return pairs;
}

/** Seconds → "1:02:03" / "2:03". */
export function clock(s) {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

// ── timelines ────────────────────────────────────────────────────────────────

/** The three timelines as { main, secondary, broll }: each { name, items: [{ clip, at }], length } with `at` in seconds.
 *  Main and Secondary share one time line (a clip of Secondary sits at the same time as the Main it was shot beside);
 *  B-roll is its clips back to back in the order they were shot. */
export function timelines(clips) {
  const ok = clips.filter((c) => !c.error);
  const main = ok.filter((c) => c.role === 'main').sort((a, b) => a.start - b.start);
  const candidates = ok.filter((c) => c.role === 'secondary');
  const sec = candidates.filter(c => offsetOf(c) !== null);
  const review = candidates.filter(c => offsetOf(c) === null).map(clip => ({ clip, at: null }));
  const place = mainPlacement(main);
  const placed = (list) => list.map((clip) => ({ clip, at: clip.role === 'main' ? place.get(clip.id) : offsetOf(clip) }));
  let m = placed(main), s = placed(sec).sort((a, b) => a.at - b.at);
  const lead = Math.min(0, ...m.map((x) => x.at), ...s.map((x) => x.at));
  m = m.map((x) => ({ ...x, at: x.at - lead }));
  s = s.map((x) => ({ ...x, at: x.at - lead }));
  const length = (items) => items.reduce((n, x) => Math.max(n, x.at + x.clip.duration), 0);
  let at = 0;
  const b = ok.filter((c) => c.role === 'broll').sort((x, y) => x.start - y.start).map((clip) => { const x = { clip, at }; at += clip.duration; return x; });
  return {
    main: { name: 'Main', items: m, length: length(m) },
    unmatched: { name: 'Unmatched', items: review, length: 0 },
    secondary: { name: 'Secondary', items: s, length: length(s) },
    broll: { name: 'B-roll', items: b, length: length(b) },
  };
}

/** How many clips each role holds. */
export function counts(clips) {
  const n = { main: 0, secondary: 0, broll: 0, error: 0 };
  for (const c of clips) { if (c.error) n.error++; else n[c.role]++; }
  return n;
}

// ── FCPXML ───────────────────────────────────────────────────────────────────

const RATES = [[24000, 1001, 23.976], [24, 1, 24], [25, 1, 25], [30000, 1001, 29.97], [30, 1, 30], [50, 1, 50], [60000, 1001, 59.94], [60, 1, 60]];

/** The timeline's frame rate as { num, den } (frames per second = num / den), snapped to a standard rate. */
export function frameRate(fps) {
  const hit = RATES.reduce((a, b) => (Math.abs(b[2] - fps) < Math.abs(a[2] - fps) ? b : a));
  return { num: hit[0], den: hit[1] };
}

/** The file's own start timecode: { frames, num, den, df } at the clip's own rate, or null. A drop-frame code ("10:23:45;12",
 *  29.97 / 59.94) skips frame numbers 0 and 1 (2 and 4 at 59.94) every minute except each tenth, so frames are counted back. */
export function tcFrames(c) {
  const m = /^(\d\d):(\d\d):(\d\d)([:;])(\d\d)$/.exec(c.timecode ?? '');
  if (!m) return null;
  const { num, den } = frameRate(c.fps);
  const nominal = Math.round(num / den);
  const h = +m[1], mi = +m[2], sec = +m[3], f = +m[5];
  let frames = (h * 3600 + mi * 60 + sec) * nominal + f;
  const df = m[4] === ';' && den === 1001 && nominal % 30 === 0;
  if (df) { const drop = nominal / 15, total = h * 60 + mi; frames -= drop * (total - Math.floor(total / 10)); }
  return { frames, num, den, df };
}

/** The file's start timecode as a time in seconds, "0" when it has none. */
export function tcSeconds(c) {
  const t = tcFrames(c);
  return t ? (t.frames * t.den) / t.num : 0;
}

/** The same as the rational text FCPXML wants ("10:23:45:12" at 25 fps → "935637/25s"), "0s" when none. Resolve matches a
 *  file by its timecode: an asset that says it starts at 0 when the file starts at 10:23:45 is not the file. */
export function tcStart(c) {
  const t = tcFrames(c);
  return !t || t.frames === 0 ? '0s' : `${t.frames * t.den}/${t.num}s`;
}

/** Audio channels of a clip, read from its stream details ("pcm_s24be 4 channels", "aac stereo"); 2 when unknown. */
export function audioChannels(c) {
  const d = String(c.detail ?? '');
  const n = /(\d+) channels/.exec(d);
  return n ? +n[1] : /\bmono\b/.test(d) ? 1 : 2;
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The FCPXML 1.9 text of one timeline. `fmt` = { width, height, fps } of the sequence. */
export function fcpxml(tl, fmt, eventName = 'Banditur Ordna') {
  const { num, den } = frameRate(fmt.fps);
  const frames = (sec) => Math.max(0, Math.round((sec * num) / den));
  const t = (f) => (f === 0 ? '0s' : `${f * den}/${num}s`);
  // a file's length in whole frames of its own rate (not milliseconds, which are on no frame grid)
  const assetDuration = (c) => { const r = frameRate(c.fps); return `${Math.max(1, Math.round((c.duration * r.num) / r.den)) * r.den}/${r.num}s`; };
  const w = fmt.width || 1920, h = fmt.height || 1080;
  const fid = (c) => `${c.width}x${c.height}@${c.fps}`;
  const formats = new Map([[`${w}x${h}@${fmt.fps}`, { id: 'r1', w, h, den, num }]]);
  let n = 1;
  const resources = [];
  const assets = new Map();
  const all = [...tl.items, ...(tl.lanes ?? [])];
  for (const { clip: c } of all) {
    if (assets.has(c.id)) continue;
    let fr = formats.get(fid(c));
    if (!fr) { const r = frameRate(c.fps); fr = { id: `r${++n}`, w: c.width, h: c.height, den: r.den, num: r.num }; formats.set(fid(c), fr); }
    assets.set(c.id, { id: `r${++n}`, fmt: fr });
  }
  const rateName = (f) => ({ 24000: '2398', 24: '24', 25: '25', 30000: '2997', 30: '30', 50: '50', 60000: '5994', 60: '60' })[f.num] ?? '';
  const fmtXml = [...formats.values()].map((f) => `    <format id="${f.id}" name="FFVideoFormat${f.h}p${rateName(f)}" frameDuration="${f.den}/${f.num}s" width="${f.w}" height="${f.h}"/>`);
  for (const { clip: c } of all) {
    const a = assets.get(c.id);
    if (a.done) continue;
    a.done = true;
    resources.push(`    <asset id="${a.id}" name="${esc(stem(c.path))}" uid="${esc(c.id)}" src="${esc(fileUrl(c.path))}" start="${tcStart(c)}" duration="${assetDuration(c)}" hasVideo="1"${c.audio ? ` hasAudio="1" audioSources="1" audioChannels="${audioChannels(c)}" audioRate="48000"` : ''} format="${a.fmt.id}"/>`);
  }

  // Spine: clips that fit one after another (with gaps between); a clip that overlaps an earlier one goes on a lane above it.
  // `tl.lanes` (Secondary) are anchored above the spine clip (or gap) they start under: track 2 over Main's track 1.
  const sorted = [...tl.items].sort((x, y) => x.at - y.at);
  const spine = [];
  let cursor = 0;
  const overlaps = [];
  for (const it of sorted) {
    const at = frames(it.at), dur = Math.max(1, frames(it.clip.duration));
    if (at >= cursor) { spine.push({ it, at, dur, kids: [] }); cursor = at + dur; }
    else overlaps.push({ it, at, dur });
  }
  const laneItems = (tl.lanes ?? []).map((it) => ({ it, at: frames(it.at), dur: Math.max(1, frames(it.clip.duration)) }));
  const elems = [];
  let pos = 0;
  for (const sp of spine) {
    if (sp.at > pos) elems.push({ gap: true, at: pos, dur: sp.at - pos, kids: [] });
    elems.push(sp);
    pos = sp.at + sp.dur;
  }
  const laneEnd = laneItems.reduce((m, k) => Math.max(m, k.at + k.dur), 0);
  if (laneEnd > pos) { elems.push({ gap: true, at: pos, dur: laneEnd - pos, kids: [] }); pos = laneEnd; }
  const hostOf = (at) => [...elems].reverse().find((e) => e.at <= at) ?? elems[0];
  for (const k of [...laneItems, ...overlaps]) hostOf(k.at).kids.push(k);
  const clipXml = (x, extra = '') => {
    const c = x.it.clip, a = assets.get(c.id);
    const df = tcFrames(c)?.df ? 'DF' : 'NDF';
    return `<asset-clip ref="${a.id}" name="${esc(stem(c.path))}" offset="${t(x.at)}" start="${tcStart(c)}" duration="${t(x.dur)}" format="${a.fmt.id}" tcFormat="${df}"${extra}`;
  };
  // Reserve lanes per explicitly assigned camera across the whole timeline, including
  // across spine splits. Simultaneous clips from one camera use additional lanes.
  const byCamera = new Map();
  for (const k of [...laneItems, ...overlaps].sort((a, b) => a.at - b.at)) {
    const key = k.it.clip.binId ?? '__legacy__';
    if (!byCamera.has(key)) byCamera.set(key, []);
    byCamera.get(key).push(k);
  }
  const assigned = new Map();
  let laneBase = 1;
  for (const group of byCamera.values()) {
    const ends = [];
    for (const k of group) {
      let lane = ends.findIndex((e) => e <= k.at);
      if (lane < 0) lane = ends.length;
      ends[lane] = k.at + k.dur;
      assigned.set(k, laneBase + lane);
    }
    laneBase += ends.length;
  }
  const body = [];
  for (const e of elems) {
    // an anchored clip's offset is in its parent's own time, which starts at the parent's source timecode (a gap: 0)
    const base = e.gap ? 0 : Math.round((tcSeconds(e.it.clip) * num) / den);
    const kids = e.kids.map((k) => ({ k, lane: assigned.get(k) })).map(({ k, lane }) => `\n            ${clipXml({ ...k, at: base + k.at - e.at }, ` lane="${lane}"`)}/>`).join('');
    if (e.gap) body.push(`          <gap name="Gap" offset="${t(e.at)}" start="0s" duration="${t(e.dur)}"${kids ? `>${kids}\n          </gap>` : '/>'}`);
    else body.push(`          ${clipXml({ ...e, at: e.at }, '')}${kids ? `>${kids}\n          </asset-clip>` : '/>'}`);
  }
  const total = Math.max(pos, 1);
  const line = body.join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.9">
  <resources>
${fmtXml.join('\n')}
${resources.join('\n')}
  </resources>
  <library>
    <event name="${esc(eventName)}">
      <project name="${esc(tl.name)}">
        <sequence format="r1" duration="${t(total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
${line}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}

/** The picture format of the sequences: Main's first clip, else the first clip of any role, else 1080p25. */
export function sequenceFormat(clips) {
  const ok = clips.filter((c) => !c.error);
  const c = ok.find((x) => x.role === 'main') ?? ok[0];
  return c ? { width: c.width, height: c.height, fps: c.fps } : { width: 1920, height: 1080, fps: 25 };
}

/** The files to write, as [{ label, text }]: "Main + Secondary" (Main on track 1, Secondary on track 2 above it, at the place
 *  Main's sound says) and "B-roll" (the rest one after another, then the clips the sound could not place); an empty timeline is not written. */
export function exportFiles(clips) {
  const tls = timelines(clips);
  const fmt = sequenceFormat(clips);
  const out = [];
  if (tls.main.items.length || tls.secondary.items.length) {
    const both = tls.main.items.length ? { name: 'Main + Secondary', items: tls.main.items, lanes: tls.secondary.items } : { name: 'Secondary', items: tls.secondary.items };
    out.push({ label: both.name, text: fcpxml(both, fmt) });
  }
  // a clip the sound could not place is not lost: it goes after the B-roll, in the order shot (it stays listed as unmatched, so it can be retried)
  const strays = tls.unmatched.items.map((x) => x.clip).sort((a, b) => a.start - b.start);
  let at = tls.broll.length;
  const items = [...tls.broll.items, ...strays.map((clip) => { const x = { clip, at }; at += clip.duration; return x; })];
  if (items.length) out.push({ label: tls.broll.name, text: fcpxml({ name: tls.broll.name, items }, fmt) });
  return out;
}
