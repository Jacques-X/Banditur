import test from 'node:test';
import assert from 'node:assert/strict';
import { toServerGuide, fromServerList, createBody, patchBody, migrationPlan, KIND } from './server-subs.js';
import { newSub, defaultSubs } from './sub-brands.js';

test('a local guide becomes a server guide with every field the server wants', () => {
  const sub = newSub('Festa');
  sub.guide.colours = [{ id: 'c', name: 'Aħdar', hex: '#0a0', use: 'x' }];
  sub.guide.logos = [{ id: 'l', label: 'Logo', url: 'https://drive.google.com/file/d/abcdefghij/view', note: '' }, { id: 'm', label: 'Mhux', url: 'http://evil.example', note: '' }];
  const g = toServerGuide(sub.guide);
  assert.equal(g.colours[0].hex, '#00AA00');
  assert.equal(g.logos[1].url, '', 'a link that is not Drive never goes up');
  for (const k of ['logos', 'colours', 'fonts', 'sizes', 'templates', 'lut', 'tone', 'examples', 'dos', 'donts']) assert.ok(k in g, k);
});

test('a link over 500 characters is dropped rather than refused by the server', () => {
  const g = toServerGuide({ logos: [{ id: 'l', label: 'L', url: `https://drive.google.com/file/d/${'a'.repeat(600)}`, note: '' }] });
  assert.equal(g.logos[0].url, '');
});

test('the list answer splits into committees and seasons, keeping ids and revisions', () => {
  const r = fromServerList({ brands: [
    { id: 'u1', kind: 'committee', name: 'Armar', guide: {}, revision: 3 },
    { id: 'u2', kind: 'season', name: 'Festa', guide: null, revision: 1 },
    { id: 'u3', kind: 'other', name: 'x', guide: {}, revision: 1 },
  ] });
  assert.deepEqual(r.committees.map((x) => [x.id, x.revision]), [['u1', 3]]);
  assert.equal(r.seasons[0].guide.colours.length, 0);
  assert.deepEqual(fromServerList(null), { committees: [], seasons: [] });
});

test('request bodies', () => {
  assert.equal(createBody('committees', ' Armar ', {}).kind, KIND.committees);
  assert.equal(createBody('seasons', 'Festa', {}).name, 'Festa');
  assert.deepEqual(patchBody(2, { name: ' Nova ' }), { revision: 2, name: 'Nova' });
  assert.equal('guide' in patchBody(2, { name: 'x' }), false);
  assert.ok(patchBody(2, { guide: {} }).guide.tone);
});

test('migration uploads only local brands the server lacks (same kind, any letter case)', () => {
  const local = defaultSubs();
  local.seasons.push(newSub('Festa'));
  const remote = { committees: [{ name: 'ARMAR' }], seasons: [{ name: 'Festa' }] };
  const plan = migrationPlan(local, remote);
  assert.deepEqual(plan.map((p) => [p.kind, p.sub.name]), [['committees', 'Żgħażagħ']]);
  assert.equal(migrationPlan(local, { committees: [], seasons: [] }).length, 3);
});

test('migration respects the 24-per-kind limit', () => {
  const local = { committees: Array.from({ length: 5 }, (_, i) => newSub(`K${i}`)), seasons: [] };
  const remote = { committees: Array.from({ length: 22 }, (_, i) => ({ name: `R${i}` })), seasons: [] };
  assert.equal(migrationPlan(local, remote).length, 2);
});
