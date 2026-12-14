import test from 'node:test';
import assert from 'node:assert/strict';
import * as O from './ordna.js';

const raw = (path, start, duration, o = {}) => ({ path, start, duration, start_source: 'metadata', width: 1920, height: 1080, fps: 25, codec: 'h264', audio: true, model: '', ...o });
const mk = (list) => list.map((r, i) => O.clipFrom(r, 'c' + i));

// Main camera A: two files back to back (0-600, 600-1200) + one loose clip long after; camera B: detached clips; camera C: far away.
const pile = () => mk([
  raw('/x/A001.mp4', 1000, 600), raw('/x/A002.mp4', 1600, 600), raw('/x/A003.mp4', 9000, 30),
  raw('/x/IMG_1.mov', 1100, 60, { width: 3840, height: 2160, codec: 'hevc', fps: 30 }),
  raw('/x/IMG_2.mov', 1900, 45, { width: 3840, height: 2160, codec: 'hevc', fps: 30 }),
  raw('/x/GX01.mp4', 20000, 20, { width: 2704, height: 1520, fps: 50 }),
  { path: '/x/broken.mp4', error: 'x' },
]);

test('only video files are taken, once each', () => {
  assert.deepEqual(O.videoPaths(['/a/x.MP4', '/a/x.MP4', '/a/y.txt', '/a/z.mov']), ['/a/x.MP4', '/a/z.mov']);
});

test('the longest continuous recording is Main, detached clips shot beside it are Secondary, the rest B-roll', () => {
  const clips = pile();
  O.classify(clips);
  const roles = Object.fromEntries(clips.map((c) => [c.name, c.role]));
  assert.equal(roles['A001.mp4'], 'main');
  assert.equal(roles['A002.mp4'], 'main');
  assert.equal(roles['A003.mp4'], 'broll');       // the main camera's own loose clip
  assert.equal(roles['IMG_1.mov'], 'secondary');
  assert.equal(roles['IMG_2.mov'], 'secondary');
  assert.equal(roles['GX01.mp4'], 'broll');       // shot hours later
  assert.deepEqual(O.counts(clips), { main: 2, secondary: 2, broll: 2, error: 1 });
});

test('with one camera only, a single long take is Main and nothing is Secondary', () => {
  const clips = mk([raw('/x/A1.mp4', 0, 300), raw('/x/A2.mp4', 5000, 10)]);
  O.classify(clips);
  assert.deepEqual(clips.map((c) => c.role), ['main', 'broll']);
});

test('the sync job lists Main at its time offsets and the Secondary clips without an answer', () => {
  const clips = pile(); O.classify(clips);
  const job = O.syncJob(clips);
  assert.deepEqual(job.main.map((m) => m.offset), [0, 600]);
  assert.deepEqual(job.clips.map((c) => [c.id, c.offset]), [['c3', 100], ['c4', 900], ['c5', 19000]]);   // c5: another camera's B-roll, searched in case its clock is far off
  assert.ok(job.clips.every((c) => typeof c.camera === 'string' && c.camera));
  O.applySync(clips, [{ id: 'c3', offset: 97.5, shift: -2.5, confidence: 20, method: 'audio' }, { id: 'c4', offset: 900, shift: 0, confidence: 2, method: 'time' }]);
  assert.equal(O.syncJob(clips)?.clips.length, 1);     // only the B-roll candidate is left
  O.applySync(clips, [{ id: 'c5', offset: 19000, shift: 0, confidence: 3, method: 'time' }]);
  assert.equal(O.syncJob(clips), null);
});

test('Secondary sits where the sound says; Main and Secondary share a start, B-roll runs back to back', () => {
  const clips = pile(); O.classify(clips);
  O.applySync(clips, [{ id: 'c3', offset: 97.5, method: 'audio' }]);
  const t = O.timelines(clips);
  assert.deepEqual(t.main.items.map((x) => x.at), [0, 600]);
  assert.deepEqual(t.secondary.items.map((x) => x.at), [97.5, 900]);
  assert.deepEqual(t.broll.items.map((x) => [x.clip.name, x.at]), [['A003.mp4', 0], ['GX01.mp4', 30]]);
  assert.equal(t.broll.length, 50);
});

test('a Secondary clip that starts before Main moves everything so no time is negative', () => {
  const clips = mk([raw('/x/A1.mp4', 100, 300), raw('/x/IMG_1.mov', 90, 60, { width: 3840, height: 2160, codec: 'hevc' })]);
  O.classify(clips);
  const t = O.timelines(clips);
  assert.deepEqual(t.main.items.map((x) => x.at), [10]);
  assert.deepEqual(t.secondary.items.map((x) => x.at), [0]);
});

test('frame rates snap to the standard ones', () => {
  assert.deepEqual(O.frameRate(29.97), { num: 30000, den: 1001 });
  assert.deepEqual(O.frameRate(25), { num: 25, den: 1 });
  assert.deepEqual(O.frameRate(23.98), { num: 24000, den: 1001 });
});

test('FCPXML: one asset per file, frame-aligned times, gaps, file URLs, escaped names', () => {
  const clips = mk([raw('/x/A & B/A1.mp4', 0, 10.04), raw('/x/A & B/A2.mp4', 14, 5)]);
  O.classify(clips);
  const xml = O.fcpxml(O.timelines(clips).main, O.sequenceFormat(clips));
  assert.match(xml, /<fcpxml version="1.9">/);
  assert.match(xml, /src="file:\/\/\/x\/A%20%26%20B\/A1\.mp4"/);
  assert.match(xml, /<asset-clip [^>]*offset="0s"[^>]*duration="251\/25s"/); // 10.04 s → 251 frames
  assert.match(xml, /<gap [^>]*offset="251\/25s"[^>]*duration="99\/25s"/);   // up to 14 s
  assert.match(xml, /<asset-clip [^>]*offset="350\/25s"/);
  assert.equal((xml.match(/<asset /g) ?? []).length, 2);
  assert.equal((xml.match(/<format /g) ?? []).length, 1);
  assert.match(xml, /<sequence format="r1" duration="475\/25s"/);
});

test('FCPXML: a clip overlapping an earlier one goes on a lane above it', () => {
  const clips = mk([raw('/x/A1.mp4', 0, 100), raw('/x/I1.mov', 10, 20, { width: 1280, height: 720 }), raw('/x/I2.mov', 15, 20, { width: 1280, height: 720 })]);
  O.classify(clips);
  clips[1].role = 'secondary'; clips[2].role = 'secondary';
  const xml = O.fcpxml(O.timelines(clips).secondary, O.sequenceFormat(clips));
  assert.match(xml, /lane="1"/);
});

test('exportFiles skips empty timelines', () => {
  const clips = mk([raw('/x/A1.mp4', 0, 100)]);
  O.classify(clips);
  assert.deepEqual(O.exportFiles(clips).map((f) => f.label), ['Main + Secondary']);
});

test('clock formats seconds', () => { assert.equal(O.clock(125), '2:05'); assert.equal(O.clock(3725), '1:02:05'); });

test('a camera whose clock is hours off: its B-roll is searched, and becomes Secondary where its sound is found', () => {
  const clips = pile(); O.classify(clips);
  O.applySync(clips, [{ id: 'c3', offset: 97.5, shift: -2.5, confidence: 20, method: 'audio' }, { id: 'c4', offset: 900, shift: 0, confidence: 2, method: 'time' }]);
  O.applySync(clips, [{ id: 'c5', offset: 400, shift: -18600, confidence: 14, method: 'audio' }]);
  assert.equal(clips[5].role, 'secondary');
  assert.equal(clips[5].sync.offset, 400);
  O.classify(clips);                                   // more footage is added later: the found clip stays
  assert.equal(clips[5].role, 'secondary');
  assert.equal(clips[5].sync.offset, 400);
  const other = pile(); O.classify(other);
  O.applySync(other, [{ id: 'c5', offset: 19000, shift: 0, confidence: 3, method: 'time' }]);
  assert.equal(other[5].role, 'broll');                // nothing found: stays B-roll, is not searched again
  assert.ok(!O.syncJob(other)?.clips.some((c) => c.id === 'c5'));
});

test('Main files that follow each other within a second or two are placed back to back; a real gap stays', () => {
  const clips = mk([raw('/x/A1.mp4', 100, 600), raw('/x/A2.mp4', 699, 600), raw('/x/A3.mp4', 1302, 60)]);
  const p = O.mainPlacement(clips);
  assert.deepEqual([p.get('c0'), p.get('c1'), p.get('c2')], [0, 600, 1202]);   // c1 snaps (599 → 600), c2 is 2 s after c1's end: a real gap
});

test('a role chosen by hand survives adding more footage', () => {
  const clips = pile(); O.classify(clips);
  clips[2].role = 'secondary'; clips[2].manual = true;
  O.classify(clips);
  assert.equal(clips[2].role, 'secondary');
});

test('two Sony cameras that both name clips C0001 and shoot 4K 25p are told apart by model/serial and stream details', () => {
  const sony = { width: 3840, height: 2160, fps: 25, codec: 'h264' };
  const a = mk([raw('/x/fx3/C0001.MP4', 0, 300, { ...sony, model: 'ILME-FX3 #111', detail: 'High 4:2:2 Intra|yuv422p10le|pcm_s24be 4 channels' }),
                raw('/x/a7/C0001.MP4', 10, 60, { ...sony, model: 'ILCE-7RM4 #222', detail: 'High|yuv420p|pcm_s16be stereo' }),
                raw('/x/a7/C0002.MP4', 100, 60, { ...sony, model: 'ILCE-7RM4 #222', detail: 'High|yuv420p|pcm_s16be stereo' })]);
  assert.notEqual(O.signature(a[0]), O.signature(a[1]));
  assert.equal(O.signature(a[1]), O.signature(a[2]));
  O.classify(a);
  assert.deepEqual(a.map((c) => c.role), ['main', 'secondary', 'secondary']);
});

test('Sony proxy files on a card are not footage', () => {
  assert.deepEqual(O.videoPaths(['/card/PRIVATE/M4ROOT/CLIP/C0001.MP4', '/card/PRIVATE/M4ROOT/SUB/C0001S03.MP4', '/x/C0002S03.MP4']), ['/card/PRIVATE/M4ROOT/CLIP/C0001.MP4']);
});

test('the report lists every clip with its role, start and sync answer', () => {
  const clips = pile(); O.classify(clips);
  O.applySync(clips, [{ id: 'c3', offset: 97.5, shift: -2.5, confidence: 20, method: 'audio' }]);
  const text = O.report(clips);
  assert.match(text, /A001\.mp4\tmain/);
  assert.match(text, /IMG_1\.mov\tsecondary\tstart 100\.0s \(metadata\)\t60\.0s.*sync audio shift -2\.5s best 20\.0/);
  assert.match(text, /broken\.mp4\tERROR/);
});

test('a file with its own start timecode says so: the asset and the clip start there, not at 0', () => {
  assert.equal(O.tcStart({ timecode: '10:23:45:12', fps: 25 }), '935637/25s');
  assert.equal(O.tcStart({ timecode: '00:00:00:00', fps: 25 }), '0s');
  assert.equal(O.tcStart({ timecode: '', fps: 25 }), '0s');
  assert.equal(O.tcStart({ timecode: '01:00:00:00', fps: 29.97 }), '108108000/30000s');   // 3600 s × 30 frames, each 1001/30000 s
  assert.equal(O.tcStart({ timecode: '01:00:00;00', fps: 29.97 }), `${107892 * 1001}/30000s`);   // drop-frame: 108 numbers skipped in the hour
  assert.equal(O.tcStart({ timecode: '00:00:59;29', fps: 29.97 }), `${(59 * 30 + 29) * 1001}/30000s`);   // before the first drop: nothing skipped
  const clips = mk([raw('/x/C0001.MP4', 0, 30, { timecode: '10:23:45:12' })]); O.classify(clips);
  const x = O.exportFiles(clips)[0].text;
  assert.match(x, /<asset [^>]*start="935637\/25s"/);
  assert.match(x, /<asset-clip [^>]*start="935637\/25s"/);
});

// Attributes FCPXML 1.9 allows on the elements Ordna writes (from the DTD); anything else makes Resolve or Final Cut refuse the file.
const ALLOWED = {
  fcpxml: ['version'], resources: [], format: ['id', 'name', 'frameDuration', 'width', 'height', 'colorSpace'],
  asset: ['id', 'name', 'uid', 'src', 'start', 'duration', 'hasVideo', 'hasAudio', 'format', 'videoSources', 'audioSources', 'audioChannels', 'audioRate', 'auxVideoFlags'],
  library: ['location'], event: ['name', 'uid'], project: ['name', 'uid', 'modDate'],
  sequence: ['format', 'duration', 'tcStart', 'tcFormat', 'audioLayout', 'audioRate', 'renderColorSpace', 'keywords'],
  spine: ['name', 'format', 'offset', 'start', 'duration', 'lane'], gap: ['name', 'offset', 'start', 'duration', 'lane'],
  'asset-clip': ['ref', 'name', 'offset', 'start', 'duration', 'format', 'tcFormat', 'tcStart', 'lane', 'audioRole', 'videoRole', 'enabled'],
};
const rational = /^(\d+\/\d+s|0s)$/;

test('every file Ordna writes is well formed, uses only FCPXML 1.9 attributes and keeps all times as rational seconds', () => {
  const sony = { width: 3840, height: 2160, fps: 25, codec: 'h264', detail: 'High|yuv420p|pcm_s24be 4 channels' };
  const clips = mk([raw('/x/A/C0001.MP4', 1000, 300, { ...sony, timecode: '10:23:45:12' }), raw('/x/A/C0002.MP4', 1300, 300, sony),
    raw('/x/B/C0001.MP4', 1100, 40, { fps: 23.976, width: 1920, height: 1080, codec: 'hevc', timecode: '01:00:00:00' }),
    raw('/x/B/C0002.MP4', 1500, 30, { fps: 29.97, timecode: '01:00:00;00' }), raw('/x/B/C0003.MP4', 1505, 30, { fps: 50 }),
    raw('/x/D.MP4', 9000, 20, { fps: 59.94 })]);
  O.classify(clips);
  clips[5].role = 'broll';
  const files = O.exportFiles(clips);
  assert.deepEqual(files.map((f) => f.label), ['Main + Secondary', 'B-roll']);
  for (const f of files) {
    const tags = [...f.text.matchAll(/<([A-Za-z-]+)((?:\s+[A-Za-z:]+="[^"]*")*)\s*\/?>/g)];
    for (const [, tag, attrs] of tags) {
      assert.ok(tag in ALLOWED, `${f.label}: element ${tag}`);
      for (const [, name, value] of attrs.matchAll(/\s([A-Za-z:]+)="([^"]*)"/g)) {
        assert.ok(ALLOWED[tag].includes(name), `${f.label}: <${tag}> ${name}`);
        if (['offset', 'start', 'duration', 'tcStart', 'frameDuration'].includes(name) && tag !== 'sequence' || name === 'duration') {
          assert.match(value, name === 'frameDuration' ? /^\d+\/\d+s$/ : rational, `${f.label}: <${tag}> ${name}="${value}"`);
        }
      }
    }
  }
  const both = files.find((f) => f.label === 'Main + Secondary').text;
  assert.match(both, /audioChannels="4"/);                       // the FX3 file's four channels, not a stereo guess
  assert.match(both, /<asset [^>]*duration="7500\/25s"/);       // 300 s in whole frames of its own rate
  assert.match(both, /<asset [^>]*duration="959959\/24000s"/);  // 40 s at 23.976 in that file's own frames
  assert.match(both, /tcFormat="DF"/);                           // the 29.97 clip's timecode is drop-frame
  assert.match(both, /name="FFVideoFormat1080p2398"/);
  assert.match(both, /lane="1"/);                                // Secondary is track 2 over Main's track 1
});

test('Secondary sits on track 2 above Main (lane 1), in its parent\'s own time: the parent\'s source timecode counts', () => {
  const clips = mk([raw('/x/M.MP4', 0, 600, { timecode: '00:01:00:00' }),
    raw('/x/S1.MP4', 100, 60, { width: 1280, height: 720 }), raw('/x/S2.MP4', 200, 60, { width: 1280, height: 720 }), raw('/x/S3.MP4', 230, 60, { width: 1280, height: 720 })]);
  O.classify(clips);
  assert.deepEqual(clips.map((c) => c.role), ['main', 'secondary', 'secondary', 'secondary']);
  const files = O.exportFiles(clips);
  assert.deepEqual(files.map((f) => f.label), ['Main + Secondary']);
  const x = files[0].text;
  // the parent starts at 60 s of source timecode, so a clip 100 s into it is at 160 s
  assert.match(x, /name="S1" offset="4000\/25s"[^>]*lane="1"/);
  assert.match(x, /name="S2" offset="6500\/25s"[^>]*lane="1"/);
  assert.match(x, /name="S3" offset="7250\/25s"[^>]*lane="2"/);   // overlaps S2 (200-260 s): the next lane
  assert.equal((x.match(/<asset-clip /g) ?? []).length, 4);
});

test('Secondary clips that start where Main has a gap hang on a gap, and the timeline reaches their end', () => {
  const clips = mk([raw('/x/M1.MP4', 0, 100), raw('/x/M2.MP4', 100, 100), raw('/x/S.MP4', 150, 50, { width: 1280, height: 720 })]);
  O.classify(clips);
  O.applySync(clips, [{ id: 'c2', offset: 500, shift: 350, confidence: 20, method: 'audio' }]);   // sound puts it after Main ends
  const x = O.exportFiles(clips)[0].text;
  assert.match(x, /<gap [^>]*>\s*<asset-clip [^>]*name="S"/);
  assert.match(x, /<sequence [^>]*duration="13750\/25s"/);   // 550 s
});


// ── the exported positions, read back from the XML ───────────────────────────

const rat = (v) => { if (v === '0s') return 0; const m = /^(\d+)\/(\d+)s$/.exec(v); return +m[1] / +m[2]; };
const attrsOf = (s) => Object.fromEntries([...s.matchAll(/([A-Za-z:]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
/** The XML as a tree of { tag, attrs, kids } (enough for FCPXML: no text, no entities in the structure). */
function parseTree(xml) {
  const root = { tag: '#root', attrs: {}, kids: [] };
  const stack = [root];
  for (const m of xml.replace(/<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g, '').matchAll(/<(\/?)([A-Za-z-]+)((?:\s+[A-Za-z:]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, close, tag, attrs, self] = m;
    if (close) { stack.pop(); continue; }
    const node = { tag, attrs: attrsOf(attrs), kids: [] };
    stack[stack.length - 1].kids.push(node);
    if (!self) stack.push(node);
  }
  return root.kids[0];
}
const CHILDREN = { fcpxml: ['resources', 'library'], resources: ['format', 'asset'], library: ['event'], event: ['project'], project: ['sequence'], sequence: ['spine'], spine: ['asset-clip', 'gap'], 'asset-clip': ['asset-clip'], gap: ['asset-clip'], format: [], asset: [] };
function checkTree(n) { for (const k of n.kids) { assert.ok(CHILDREN[n.tag].includes(k.tag), `<${k.tag}> inside <${n.tag}>`); checkTree(k); } }

test('Sony-style fixture: 29.97 drop-frame timecodes, overlapping Secondary clips; every Secondary clip sits at Main + its sync offset', () => {
  const fx3 = { width: 3840, height: 2160, fps: 29.97, codec: 'h264', model: 'ILME-FX3 #1', detail: 'High 4:2:2 Intra|yuv422p10le|pcm_s24be 4 channels' };
  const a7 = { width: 3840, height: 2160, fps: 29.97, codec: 'h264', model: 'ILCE-7RM4 #2', detail: 'High|yuv420p|pcm_s16be stereo' };
  const clips = mk([
    raw('/Volumes/SSD/FX3/C0001.MP4', 1000, 300, { ...fx3, timecode: '10:23:45;12' }),
    raw('/Volumes/SSD/FX3/C0002.MP4', 1300, 300, { ...fx3, timecode: '10:28:45;12' }),
    raw('/Volumes/SSD/A7/C0001.MP4', 1100, 60, { ...a7, timecode: '09:00:00;00' }),
    raw('/Volumes/SSD/A7/C0002.MP4', 1150, 60, { ...a7, timecode: '09:02:00;00' }),
    raw('/Volumes/SSD/A7/C0003.MP4', 1400, 45, { ...a7, timecode: '09:10:00;00' }),
    raw('/Volumes/SSD/D/B0001.MP4', 9000, 20, { ...a7, width: 1920, height: 1080, model: 'X' }),
  ]);
  O.classify(clips);
  assert.deepEqual(clips.map((c) => c.role), ['main', 'main', 'secondary', 'secondary', 'secondary', 'broll']);
  const syncs = [103.4, 140.0, 398.25];   // where the sound put the three Secondary clips on Main's time line (the second overlaps the first)
  O.applySync(clips, clips.slice(2, 5).map((c, i) => ({ id: c.id, offset: syncs[i], shift: 0, confidence: 20, method: 'audio' })));
  const files = O.exportFiles(clips);
  assert.deepEqual(files.map((f) => f.label), ['Main + Secondary', 'B-roll']);
  const fcp = parseTree(files[0].text);
  checkTree(fcp);
  assert.equal(fcp.tag, 'fcpxml');
  const res = fcp.kids[0].kids, assets = new Map(res.filter((r) => r.tag === 'asset').map((r) => [r.attrs.id, r.attrs]));
  const spine = fcp.kids[1].kids[0].kids[0].kids[0].kids[0];
  const frame = 1001 / 30000;
  const place = [];   // [name, seconds on the timeline, lane]
  let mainEnd = 0;
  for (const e of spine.kids) {
    const at = rat(e.attrs.offset);
    if (e.tag === 'asset-clip') {
      assert.ok(Math.abs(at - mainEnd) < 1e-9, 'Main clips follow each other with no gap or overlap');
      mainEnd = at + rat(e.attrs.duration);
      assert.equal(e.attrs.start, assets.get(e.attrs.ref).start);          // the clip starts where its file's timecode does
    }
    for (const k of e.kids) {
      // an anchored clip's offset is in its parent's own time (which starts at the parent's start)
      place.push([assets.get(k.attrs.ref).name + '/' + k.attrs.name, at + (rat(k.attrs.offset) - rat(e.attrs.start ?? '0s')), +k.attrs.lane]);
    }
  }
  const sec = place.map(([, t, lane]) => [t, lane]);
  assert.equal(sec.length, 3);
  syncs.forEach((s, i) => assert.ok(Math.abs(sec[i][0] - s) <= frame / 2 + 1e-9, `Secondary ${i}: ${sec[i][0]} vs ${s}`));
  assert.deepEqual(sec.map((x) => x[1]), [1, 2, 1]);                       // the overlapping one goes up a lane; the later one drops back to lane 1
  assert.ok(Math.abs(rat(fcp.kids[1].kids[0].kids[0].kids[0].attrs.duration) - 600) < 0.01);   // two 300 s Main clips
});

test('a clip placed by its camera\'s clock error sits at the corrected time, not the time stamp', () => {
  const clips = mk([raw('/x/A.mp4', 1000, 600), raw('/x/B.mp4', 4700, 3, { width: 3840, height: 2160, codec: 'hevc' })]);
  O.classify(clips);
  clips[1].role = 'secondary';
  O.applySync(clips, [{ id: 'c1', offset: 1100, shift: -3600, confidence: 0, method: 'clock' }]);
  assert.equal(clips[1].sync.method, 'clock');
  assert.equal(O.offsetOf(clips[1], 1000), 1100);
});
