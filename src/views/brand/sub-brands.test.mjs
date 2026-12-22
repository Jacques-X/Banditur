import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSubs, parseSubs, newSub, withFallback, subsKey } from './sub-brands.js';
import { defaults } from './brand.js';

test('starts with two committees, no seasons and nothing made up', () => {
  const s = defaultSubs();
  assert.deepEqual(s.committees.map((c) => c.name), ['Żgħażagħ', 'Armar']);
  assert.deepEqual(s.seasons, []);
  for (const k of ['logos', 'colours', 'fonts', 'sizes', 'dos', 'donts']) assert.deepEqual(s.committees[0].guide[k], [], k);
  assert.equal(s.committees[0].guide.tone.voice, '');
});

test('empty or damaged data gives the defaults; an emptied list stays empty', () => {
  for (const bad of ['', '{', '[]', '7']) assert.equal(parseSubs(bad).committees.length, 2, bad);
  assert.deepEqual(parseSubs(JSON.stringify({ committees: [], seasons: [] })), { committees: [], seasons: [] });
});

test('a saved sub-brand keeps its own content and drops unsafe links', () => {
  const sub = newSub('  Festa  ');
  sub.guide.colours = [{ id: 'x', name: 'Aħdar', hex: '#0a0', use: '' }];
  sub.guide.logos = [{ id: 'l', label: 'Logo', url: 'http://evil.example/x', note: '' }];
  const [got] = parseSubs(JSON.stringify({ committees: [], seasons: [sub, { name: ' ' }] })).seasons;
  assert.equal(got.name, 'Festa');
  assert.equal(got.guide.colours[0].hex, '#00AA00');
  assert.equal(got.guide.logos[0].url, '');
  assert.deepEqual(got.guide.fonts, []);
});

test('a season shows the main brand only where it has nothing of its own', () => {
  const own = newSub('Festa').guide;
  own.colours = [{ id: 'x', name: 'Aħdar', hex: '#00AA00', use: '' }];
  const { guide, from } = withFallback(own, defaults());
  assert.equal(guide.colours[0].name, 'Aħdar');
  assert.ok(!from.has('colours'));
  assert.ok(from.has('fonts') && from.has('tone') && from.has('dos'));
  assert.ok(!from.has('templates') && !from.has('lut'));
});

test('stored per profile, apart from the main guide', () => {
  assert.equal(subsKey('p1'), 'banditur_brand_subs:p1');
});
