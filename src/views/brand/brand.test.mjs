import test from 'node:test';
import assert from 'node:assert/strict';
import { driveLink, driveFileId, isDriveFolder, thumbnailUrl, normHex, rgbOf, readableOn, defaults, clean, parse, ratioOf, campaignColours } from './brand.js';

test('only https Google Drive / Docs links are kept', () => {
  assert.equal(driveLink(' https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing '), 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing');
  assert.equal(driveLink('http://drive.google.com/file/d/1AbCdEfGhIjKlMn/view'), '');
  assert.equal(driveLink('https://evil.example/drive.google.com'), '');
  assert.equal(driveLink('https://drive.google.com.evil.example/x'), '');
  assert.equal(driveLink('https://user:pw@drive.google.com/x'), '');
  assert.equal(driveLink('javascript:alert(1)'), '');
  assert.equal(driveLink(''), '');
});

test('file ids, folders and thumbnails', () => {
  const file = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view';
  assert.equal(driveFileId(file), '1AbCdEfGhIjKlMn');
  assert.equal(driveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMn'), '1AbCdEfGhIjKlMn');
  assert.equal(thumbnailUrl(file, 400), 'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMn&sz=w400');
  const folder = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn';
  assert.ok(isDriveFolder(folder));
  assert.equal(driveFileId(folder), '');
  assert.equal(thumbnailUrl(folder), '');
  assert.equal(thumbnailUrl('nonsense'), '');
});

test('hex colours', () => {
  assert.equal(normHex('abc'), '#AABBCC');
  assert.equal(normHex('#830026'), '#830026');
  assert.equal(normHex('83002'), '');
  assert.equal(normHex('#12345g'), '');
  assert.deepEqual(rgbOf('#830026'), [131, 0, 38]);
  assert.equal(rgbOf('x'), null);
  assert.equal(readableOn('#FFFFFF'), '#1C1D20');
  assert.equal(readableOn('#000000'), '#FFFFFF');
});

test('clean keeps a valid guide as it is and repairs damage', () => {
  const d = defaults();
  assert.deepEqual(clean(JSON.parse(JSON.stringify(d))), d);
  assert.deepEqual(clean(null), d);
  assert.deepEqual(clean([]), d);
  const c = clean({ logos: 'x', colours: [{ name: 'Bad', hex: 'zzz' }, { name: 'Good', hex: 'f00' }], sizes: [{ name: 'a', w: 0, h: 5 }, { name: 'b', w: '10', h: 20 }], lut: { url: 'http://x' } });
  assert.deepEqual(c.logos, d.logos);
  assert.deepEqual(c.colours.map((x) => x.hex), ['#FF0000']);
  assert.deepEqual(c.sizes.map((s) => [s.w, s.h]), [[10, 20]]);
  assert.equal(c.lut.url, '');
});

test('an emptied list stays empty (only a missing or broken one gets the defaults)', () => {
  assert.deepEqual(clean({ colours: [], dos: [] }).colours, []);
  assert.deepEqual(clean({ colours: [], dos: [] }).dos, []);
});

test('parse', () => {
  assert.deepEqual(parse(''), defaults());
  assert.deepEqual(parse('{bad'), defaults());
  assert.equal(parse(JSON.stringify({ tone: { voice: ' hi ' } })).tone.voice, 'hi');
});

test('size ratios', () => {
  assert.equal(ratioOf({ w: 1080, h: 1350 }), '4:5');
  assert.equal(ratioOf({ w: 1080, h: 1920 }), '9:16');
  assert.equal(ratioOf({ w: 1200, h: 630 }), '40:21');
});

test('campaign colours come from Kalendarju campaigns that have one', () => {
  assert.deepEqual(campaignColours([{ id: 'a', name: 'Festa', color: '#c00' }, { id: 'b', name: 'X', color: '' }, { id: 'c', name: '', color: '#fff' }]), [{ id: 'a', name: 'Festa', hex: '#CC0000' }]);
  assert.deepEqual(campaignColours(null), []);
});
