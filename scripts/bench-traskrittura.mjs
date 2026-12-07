// Edit latency and undo memory on a large transcript. Run: node --expose-gc scripts/bench-traskrittura.mjs [cues=3000]
// Compares the delta undo (SubtitleDoc) with a full-snapshot baseline (clone the whole document per edit), and the
// shared caption layout with building the front and behind .ass files separately. DOM redraws are not measured here.
import { SubtitleDoc, EDIT_RANGE, clone, splitAt, joinNext, setCueText, deleteCue } from '../src/subtitles/model.js';
import { buildAss, prepareAss, lookFromPreset, PRESETS } from '../src/subtitles/styles.js';

const N = Number(process.argv[2]) || 3000;
function transcript(n) {
  const cues = []; let t = 0;
  for (let i = 0; i < n; i++) {
    const count = 3 + (i % 4);
    const words = Array.from({ length: count }, (_, k) => ({ text: `kelma${i}_${k}`, start: t + k * 0.3, end: t + k * 0.3 + 0.25, prob: 1, speaker: 'SPEAKER_00', kw: k === 2 }));
    cues.push({ id: `c${i}`, start: t, end: t + count * 0.3 + 0.2, speaker: 'SPEAKER_00', words, style: null });
    t += count * 0.3 + 0.3;
  }
  return cues;
}
const stats = xs => { const s = [...xs].sort((a, b) => a - b); return { median: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], max: s.at(-1) }; };
const fmt = o => Object.entries(o).map(([k, v]) => `${k} ${v.toFixed(3)} ms`).join(', ');
const heap = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed / 1048576; };
const mid = c => (c.start + c.end) / 2;

// a mixed session: split, join, text edit, delete, spread over the transcript
const EDITS = 200;
const edit = (doc, n, ranged) => {
  const i = (n * 13) % (doc.cues.length - 3) + 1;
  const kind = n % 4;
  const fn = [c => splitAt(c, i, mid(c[i])), c => joinNext(c, i), c => setCueText(c, i, 'tekst ġdid hawn'), c => deleteCue(c, i)][kind];
  const range = [EDIT_RANGE.split, EDIT_RANGE.join, EDIT_RANGE.cue, EDIT_RANGE.delete][kind](i);
  return ranged ? doc.apply(fn, 'x', range) : doc.apply(fn, 'x');
};

// baseline: what the editor did before (clone everything per edit, keep it on the stack)
class FullDoc {
  constructor(cues) { this.cues = cues; this.stack = []; }
  apply(fn) { const before = clone(this.cues); if (!fn(this.cues)) { this.cues = before; return false; } this.stack.push(before); return true; }
}

function run(label, make, step) {
  const m0 = heap();
  const doc = make();
  const m1 = heap();
  const times = [];
  for (let n = 0; n < EDITS; n++) { const t = performance.now(); step(doc, n); times.push(performance.now() - t); }
  const m2 = heap();
  console.log(`${label.padEnd(26)} edit: ${fmt(stats(times))}; undo stack after ${EDITS} edits: +${(m2 - m1).toFixed(1)} MB (document ${(m1 - m0).toFixed(1)} MB)`);
  return doc;
}

console.log(`${N} cues, ${EDITS} edits (split / join / text / delete)`);
run('full snapshot (before)', () => new FullDoc(transcript(N)), (d, n) => {
  const i = (n * 13) % (d.cues.length - 3) + 1;
  d.apply([c => splitAt(c, i, mid(c[i])), c => joinNext(c, i), c => setCueText(c, i, 'tekst ġdid hawn'), c => deleteCue(c, i)][n % 4]);
});
const doc = run('delta (ranged)', () => new SubtitleDoc(transcript(N), { limit: 1000 }), (d, n) => edit(d, n, true));
run('delta (no range, bulk)', () => new SubtitleDoc(transcript(N), { limit: 1000 }), (d, n) => edit(d, n, false));

const times = [];
for (let n = 0; n < EDITS; n++) { const t = performance.now(); doc.undo(); times.push(performance.now() - t); }
console.log(`undo (delta)               ${fmt(stats(times))}`);
times.length = 0;
for (let n = 0; n < EDITS; n++) { const t = performance.now(); doc.redo(); times.push(performance.now() - t); }
console.log(`redo (delta)               ${fmt(stats(times))}`);

const drag = new SubtitleDoc(transcript(N), { limit: 1000 });
times.length = 0;
for (let n = 0; n < 30; n++) {
  const t = performance.now();
  drag.beginLive();
  for (let k = 0; k < 20; k++) drag.live(c => { c[1500].start += 0.001; c[1500].end += 0.001; });
  drag.commitLive('drag');
  times.push(performance.now() - t);
}
console.log(`timeline drag (begin+20 moves+commit) ${fmt(stats(times))}`);

const cues = transcript(N);
for (let i = 0; i < N; i += 7) cues[i].look = { behind: true };
const look = lookFromPreset(PRESETS[0].id);
const time = fn => { const t = performance.now(); fn(); return performance.now() - t; };
const sep = [0, 1, 2].map(() => time(() => { buildAss(cues, look, { layer: 'front' }); buildAss(cues, look, { layer: 'behind' }); }));
const once = [0, 1, 2].map(() => time(() => { const p = prepareAss(cues, look); p.build('front'); p.build('behind'); }));
console.log(`front + behind .ass: separate builds ${stats(sep).median.toFixed(1)} ms, shared layout ${stats(once).median.toFixed(1)} ms`);
