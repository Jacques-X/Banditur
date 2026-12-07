// Delta undo, edit ranges and the shared caption layout. Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SubtitleDoc, EDIT_RANGE, clone, splitAt, joinNext, trimIn, trimOut, rollIn, rollOut,
  moveFirstWordToPrev, moveLastWordToNext, deleteCue, setCueText, toggleKeyword, setCueStyle, setCueLook,
  setWordStart, joinWordWithNext, setWordText, replaceText, moveCueFree, setCueTimes, mergeArticlesInCues,
} from './model.js';
import { buildAss, prepareAss, lookFromPreset, normalizeLook, PRESETS, WORD_EFFECTS, PUNCH } from './styles.js';

// a deterministic transcript: `n` cues of 3-6 words, 2 s apart, with the odd pause
function transcript(n, seed = 7) {
  let r = seed;
  const rnd = () => (r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const cues = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    const count = 3 + Math.floor(rnd() * 4);
    const words = Array.from({ length: count }, (_, k) => ({
      text: `kelma${i}_${k}`, start: t + k * 0.3, end: t + k * 0.3 + 0.25, prob: rnd() < 0.1 ? 0.4 : 1, speaker: 'SPEAKER_00', kw: false,
    }));
    cues.push({ id: `c${i}`, start: t, end: t + count * 0.3 + 0.2, speaker: 'SPEAKER_00', words, style: null });
    t += count * 0.3 + 0.2 + (rnd() < 0.2 ? 1.5 : 0.1);
  }
  return cues;
}

// every operation the editor runs on a single cue, with its edit range
const mid = c => (c.start + c.end) / 2;
const OPS = {
  split: (c, i) => splitAt(c, i, mid(c[i])),
  join: (c, i) => joinNext(c, i),
  trimIn: (c, i) => trimIn(c, i, c[i].start + 0.2),
  trimOut: (c, i) => trimOut(c, i, c[i].end - 0.2),
  rollIn: (c, i) => rollIn(c, i, mid(c[i])),
  rollOut: (c, i) => rollOut(c, i, mid(c[i])),
  wordPrev: (c, i) => moveFirstWordToPrev(c, i),
  wordNext: (c, i) => moveLastWordToNext(c, i),
  delete: (c, i) => deleteCue(c, i),
};
const CUE_OPS = {
  text: (c, i) => setCueText(c, i, 'tekst ġdid hawn'),
  oneword: (c, i) => setCueText(c, i, 'wieħed'),
  empty: (c, i) => setCueText(c, i, '  '),
  keyword: (c, i) => toggleKeyword(c, i, 0),
  style: (c, i) => setCueStyle(c, i, PUNCH),
  look: (c, i) => setCueLook(c, i, { behind: true, posX: 0.4, posY: 0.6 }),
  wordtime: (c, i) => setWordStart(c, i, 1, (c[i].words[1]?.start ?? 0) + 0.05),
  wordtext: (c, i) => setWordText(c, i, 0, 'Ġdid'),
};

test('delta undo and redo match full snapshots through a random edit session', () => {
  const doc = new SubtitleDoc(transcript(120), { verify: true, limit: 1000 });
  const states = [JSON.stringify(doc.cues)];
  let r = 11;
  const rnd = n => Math.floor(((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32) * n);
  const names = [...Object.keys(OPS), ...Object.keys(CUE_OPS)];
  let done = 0;
  for (let step = 0; step < 400; step++) {
    const name = names[rnd(names.length)];
    const i = rnd(doc.cues.length);
    const ok = name in OPS
      ? doc.apply(c => OPS[name](c, i), name, EDIT_RANGE[name](i))
      : doc.apply(c => CUE_OPS[name](c, i), name, EDIT_RANGE.cue(i));
    if (ok) { states.push(JSON.stringify(doc.cues)); done++; }
    else assert.equal(JSON.stringify(doc.cues), states.at(-1), `${name} at ${i} that fails changes nothing`);
  }
  assert.ok(done > 150, `enough edits ran (${done})`);
  for (let k = states.length - 2; k >= 0; k--) {
    assert.ok(doc.undo() !== null);
    assert.equal(JSON.stringify(doc.cues), states[k], `undo to state ${k}`);
  }
  assert.equal(doc.undo(), null);
  for (let k = 1; k < states.length; k++) {
    assert.ok(doc.redo() !== null);
    assert.equal(JSON.stringify(doc.cues), states[k], `redo to state ${k}`);
  }
});

test('an ordinary edit stores only the affected cues', () => {
  const doc = new SubtitleDoc(transcript(3000));
  const total = JSON.stringify(doc.cues).length;
  assert.ok(doc.apply(c => splitAt(c, 1500, mid(c[1500])), 'split', EDIT_RANGE.split(1500)));
  assert.ok(doc.apply(c => joinNext(c, 10), 'join', EDIT_RANGE.join(10)));
  assert.ok(doc.apply(c => setCueText(c, 2000, 'a b c'), 'text', EDIT_RANGE.cue(2000)));
  for (const step of doc.undoStack) {
    assert.ok(!step.cues, 'a delta, not a snapshot');
    assert.ok(step.before.length + step.after.length <= 3, 'one to three cues');
    assert.ok(JSON.stringify(step).length < total / 500);
  }
});

test('the range check catches an edit that strays outside its range', () => {
  const doc = new SubtitleDoc(transcript(10), { verify: true });
  assert.throws(() => doc.apply(c => { c[5].end += 0.01; return true; }, 'x', [2, 2]), /outside/);
  const tail = new SubtitleDoc(transcript(10), { verify: true });
  assert.throws(() => tail.apply(c => { c[9].end += 0.01; return true; }, 'x', [2, 2]), /outside/);
});

test('an edit without a range keeps just the span that changed', () => {
  const doc = new SubtitleDoc(transcript(500));
  doc.cues[100].words[0].text = 'zzz';
  doc.cues[103].words[0].text = 'zzz';
  assert.ok(doc.apply(c => replaceText(c, 'zzz', 'yyy') > 0, 'replace'));
  const step = doc.undoStack.at(-1);
  assert.equal(step.at, 100);
  assert.equal(step.before.length, 4);
  assert.equal(doc.apply(c => replaceText(c, 'nothing-here', 'x') > 0, 'none'), false);
  assert.equal(doc.undoStack.length, 1);
  doc.undo();
  assert.equal(doc.cues[100].words[0].text, 'zzz');
  assert.equal(doc.cues[103].words[0].text, 'zzz');
});

test('a bulk edit that spans the transcript still undoes exactly', () => {
  const doc = new SubtitleDoc(transcript(200));
  const before = JSON.stringify(doc.cues);
  doc.cues[0].words[0].text = 'l';
  doc.cues[0].words[1].text = '-festa';
  const mid1 = JSON.stringify(doc.cues);
  assert.ok(doc.apply(c => mergeArticlesInCues(c), 'artikli'));
  assert.notEqual(JSON.stringify(doc.cues), mid1);
  doc.undo();
  assert.equal(JSON.stringify(doc.cues), mid1);
  doc.redo(); doc.undo();
  assert.equal(JSON.stringify(doc.cues), mid1);
  assert.notEqual(before, mid1);
});

test('the listeners are told which cues changed', () => {
  const doc = new SubtitleDoc(transcript(20));
  const seen = [];
  doc.onChange((kind, label, info) => seen.push([kind, info]));
  doc.apply(c => splitAt(c, 4, mid(c[4])), 'split', EDIT_RANGE.split(4));
  assert.deepEqual(seen.at(-1), ['edit', { at: 4, removed: 1, inserted: 2 }]);
  doc.undo();
  assert.deepEqual(seen.at(-1), ['undo', { at: 4, removed: 2, inserted: 1 }]);
  doc.redo();
  assert.deepEqual(seen.at(-1), ['redo', { at: 4, removed: 1, inserted: 2 }]);
  doc.replace(transcript(5), 'import');
  assert.deepEqual(seen.at(-1), ['edit', null], 'a replaced document has no range');
});

test('a timeline drag is one delta step, even when the cue hops over others', () => {
  const doc = new SubtitleDoc(transcript(300));
  const start = JSON.stringify(doc.cues);
  const first = doc.cues[20];
  doc.beginLive();
  doc.live(c => setCueTimes(c, 20, c[20].start + 0.1, c[20].end + 0.1));
  doc.live(c => moveCueFree(c, 20, doc.cues[25].end + 0.01) >= 0);
  assert.ok(doc.commitLive('Move'));
  assert.notEqual(JSON.stringify(doc.cues), start);
  assert.equal(doc.undoStack.length, 1);
  const step = doc.undoStack[0];
  assert.ok(step.before.length <= 8, `only the cues that moved are kept (${step.before.length})`);
  assert.ok(doc.cues.some(c => c.id === first.id));
  doc.undo();
  assert.equal(JSON.stringify(doc.cues), start);
  doc.redo(); doc.undo();
  assert.equal(JSON.stringify(doc.cues), start);
  // no change, no step
  doc.beginLive(); doc.live(c => setCueTimes(c, 3, c[3].start, c[3].end));
  assert.equal(doc.commitLive('x'), false);
});

test('whole-document replacement keeps a full snapshot and mixes with deltas', () => {
  const doc = new SubtitleDoc(transcript(50));
  const a = JSON.stringify(doc.cues);
  doc.apply(c => joinNext(c, 3), 'join', EDIT_RANGE.join(3));
  const b = JSON.stringify(doc.cues);
  doc.replace(transcript(40, 99), 'import');
  assert.ok(doc.undoStack.at(-1).cues, 'a snapshot');
  const c3 = JSON.stringify(doc.cues);
  doc.apply(c => deleteCue(c, 0), 'delete', EDIT_RANGE.delete(0));
  doc.undo(); assert.equal(JSON.stringify(doc.cues), c3);
  doc.undo(); assert.equal(JSON.stringify(doc.cues), b);
  doc.undo(); assert.equal(JSON.stringify(doc.cues), a);
  doc.redo(); doc.redo(); assert.equal(JSON.stringify(doc.cues), c3);
  doc.redo();
  assert.equal(doc.cues.length, 39);
});

test('the undo limit drops the oldest step; a new edit clears redo', () => {
  const doc = new SubtitleDoc(transcript(30), { limit: 5 });
  for (let i = 0; i < 8; i++) doc.apply(c => setCueStyle(c, i, PUNCH), 's', EDIT_RANGE.cue(i));
  assert.equal(doc.undoStack.length, 5);
  doc.undo();
  assert.ok(doc.canRedo);
  doc.apply(c => setCueStyle(c, 20, PUNCH), 's', EDIT_RANGE.cue(20));
  assert.ok(!doc.canRedo);
});

test('a word glued across two cues is covered by its range', () => {
  const doc = new SubtitleDoc(transcript(20), { verify: true });
  const last = doc.cues[4].words.length - 1;
  assert.ok(doc.apply(c => joinWordWithNext(c, 4, last), 'glue', EDIT_RANGE.cueJoin(4)));
  doc.undo();
  assert.equal(doc.cues[4].words.length, last + 1);
});

test('moving a word to the neighbour only fixes overlaps next to the edit', () => {
  const cues = transcript(10);
  cues[7].end = cues[8].start + 0.5;   // an overlap far from the edit
  const far = cues[7].end;
  assert.ok(moveFirstWordToPrev(cues, 2));
  assert.equal(cues[7].end, far, 'the far overlap is left alone');
});

test('front and behind files from one prepared layout equal the one-off builds', () => {
  const cues = transcript(40);
  cues[3].look = { behind: true }; cues[17].look = { behind: true }; cues[17].words[1].kw = true; cues[5].style = PUNCH;
  const looks = [
    ...PRESETS.map(p => lookFromPreset(p.id)),
    ...WORD_EFFECTS.map(w => normalizeLook({ word: w.id, rotate: true })),
    normalizeLook({ word: 'pill', box: true }),
  ];
  const endCard = { text: 'Grazzi', start: 90, end: 93 };
  for (const look of looks) {
    for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
      const opts = { width, height, title: 'T', endCard };
      const prepared = prepareAss(cues, look, opts);
      for (const layer of ['all', 'front', 'behind']) {
        assert.equal(prepared.build(layer), buildAss(cues, look, { ...opts, layer }), `${look.preset}/${look.word} ${layer}`);
      }
      assert.equal(prepared.build('front'), prepared.build('front'), 'building twice is stable');
      const events = l => prepared.build(l).split('\n').filter(x => x.startsWith('Dialogue:'));
      const end = x => events('all').filter(e => /GRAZZI/.test(e)).length;
      assert.equal(end(), 1);
      assert.ok(events('behind').length > 0 && events('behind').every(e => !/GRAZZI/.test(e)));
      assert.ok(events('front').some(e => /GRAZZI/.test(e)));
    }
  }
});

test('preparing the layout does not change the cues', () => {
  const cues = transcript(10);
  const before = JSON.stringify(cues);
  prepareAss(cues, lookFromPreset(PRESETS[0].id), {}).build('all');
  assert.equal(JSON.stringify(cues), before);
  assert.deepEqual(clone(cues), cues);
});
