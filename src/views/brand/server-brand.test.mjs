import test from 'node:test';
import assert from 'node:assert/strict';
import { fromGuide, toPutBody, weightsFromText, weightsToText, NOTES_MAX } from './server-brand.js';

const answer = () => ({
  colors: [{ name: 'Ewlieni', hex: '#830026', role: 'primary', notes: 'Titli' }],
  fonts: [{ name: 'Inter', family: 'Inter', role: 'heading', weights: [700, 400], notes: 'Titli u test' }],
  logos: [{ mediaId: '11111111-1111-4111-8111-111111111111', label: 'Logo abjad', variant: 'mono', notes: 'Fuq sfond skur' }],
  notes: 'Ton u captions.',
  revision: 3,
  updatedAt: '2026-12-15T10:00:00.000Z',
});

test('weights text ↔ weights list (whole hundreds, unique, at most 9)', () => {
  assert.deepEqual(weightsFromText('Bold 700, Medium 500'), [700, 500]);
  assert.deepEqual(weightsFromText('100 100 900 1000'), [100, 900], 'duplicates and out-of-range dropped');
  assert.deepEqual(weightsFromText(''), []);
  assert.equal(weightsToText([700, 500]), '700, 500');
  assert.equal(weightsToText([]), '');
  assert.equal(weightsToText(null), '');
});

test('fromGuide maps the server answer to the view model', () => {
  const g = fromGuide(answer());
  assert.equal(g.colours.length, 1);
  assert.equal(g.colours[0].hex, '#830026');
  assert.equal(g.colours[0].use, 'Titli');
  assert.equal(g.colours[0].role, 'primary');
  assert.equal(g.fonts[0].weights, '700, 400');
  assert.equal(g.fonts[0].family, 'Inter');
  assert.equal(g.logos[0].mediaId, '11111111-1111-4111-8111-111111111111');
  assert.equal(g.logos[0].variant, 'mono');
  assert.equal(g.logos[0].note, 'Fuq sfond skur');
  assert.equal(g.notes, 'Ton u captions.');
  assert.equal(g.revision, 3);
  assert.equal(g.updatedAt, '2026-12-15T10:00:00.000Z');
  assert.ok(g.colours[0].id && g.fonts[0].id && g.logos[0].id, 'stable ids for keyed lists');
});

test('fromGuide tolerates damaged or empty answers', () => {
  const g = fromGuide(null);
  assert.deepEqual(g.colours, []);
  assert.deepEqual(g.fonts, []);
  assert.deepEqual(g.logos, []);
  assert.equal(g.notes, '');
  assert.equal(g.revision, 0);
  const bad = fromGuide({ colors: [{ name: 'x', hex: 'nope', role: 'weird' }], logos: 'junk' });
  assert.equal(bad.colours[0].hex, '#888888');
  assert.equal(bad.colours[0].role, 'other', 'an unknown role falls back');
  assert.deepEqual(bad.logos, []);
});

test('toPutBody builds the PUT body with the revision and the profile', () => {
  const { body, dropped } = toPutBody(fromGuide(answer()), 3);
  assert.equal(body.profile_id, 'default');
  assert.equal(body.revision, 3);
  assert.deepEqual(body.colors, [{ name: 'Ewlieni', hex: '#830026', role: 'primary', notes: 'Titli' }]);
  assert.deepEqual(body.fonts, [{ name: 'Inter', family: 'Inter', role: 'heading', weights: [700, 400], notes: 'Titli u test' }]);
  assert.deepEqual(body.logos, [{ mediaId: '11111111-1111-4111-8111-111111111111', label: 'Logo abjad', variant: 'mono', notes: 'Fuq sfond skur' }]);
  assert.equal(body.notes, 'Ton u captions.');
  assert.equal(dropped, 0);
});

test('toPutBody drops entries that cannot be sent and counts them', () => {
  const vm = fromGuide(answer());
  vm.colours.push({ id: 'x', name: '', hex: 'nope', use: '' });
  vm.fonts.push({ id: 'y', name: '', family: '', weights: '' });
  vm.logos.push({ id: 'z', label: 'bla mediaId', mediaId: '', variant: 'other', note: '' });
  const { body, dropped } = toPutBody(vm, 0);
  assert.equal(dropped, 3);
  assert.equal(body.colors.length, 1);
  assert.equal(body.fonts.length, 1);
  assert.equal(body.logos.length, 1);
});

test('toPutBody caps the notes text and a missing family falls back to the name', () => {
  const vm = fromGuide(answer());
  vm.notes = 'x'.repeat(NOTES_MAX + 500);
  vm.fonts[0].family = '';
  const { body } = toPutBody(vm, 1);
  assert.equal(body.notes.length, NOTES_MAX);
  assert.equal(body.fonts[0].family, 'Inter');
});

test('a 409 reload: the conflict answer carries the stored guide, which maps like any other', () => {
  // The screen refetches after a 409; whatever comes back maps through fromGuide unchanged.
  const current = { ...answer(), revision: 4, notes: 'minn ħaddieħor' };
  const g = fromGuide(current);
  assert.equal(g.revision, 4);
  assert.equal(g.notes, 'minn ħaddieħor');
  const { body } = toPutBody(g, g.revision);
  assert.equal(body.revision, 4, 'the re-apply sends the fresh revision');
});
