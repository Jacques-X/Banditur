import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COVER_SIZE, TEXT_WIDTH, TEXT_MARGIN, TITLE_SIZES, TITLE_MIN, cleanTextStyle, dayFromTaken, coverDate, eventChoices, folderName, defaultCover,
  layoutCover, nextCoverName,
} from './cover.js';

const ev = (id, title, start, end, over = {}) => ({ id, title, start, end, allDay: false, repeat: null, ...over });
// a crude font: every letter is 0.6 em wide
const measure = (s, size) => s.length * size * 0.6;

test('the Maltese long date', () => {
  assert.equal(coverDate('2026-11-29'), "29 ta' Novembru 2026");
  assert.equal(coverDate('2026-01-05'), "5 ta' Jannar 2026");
  assert.equal(coverDate('2026-12-31T10:00'), "31 ta' Diċembru 2026");
  assert.equal(coverDate(''), '');
  assert.equal(coverDate('2026-13-01'), '');
});

test('a photo\'s day comes from its capture time', () => {
  assert.equal(dayFromTaken(Date.UTC(2026, 10, 29, 23, 30) / 1000), '2026-11-29');
  assert.equal(dayFromTaken(0), '');
  assert.equal(dayFromTaken(undefined), '');
});

test('folder name', () => {
  assert.equal(folderName('/Users/x/Pictures/Festa 2026/'), 'Festa 2026');
  assert.equal(folderName('C:\\Fotos\\Festa'), 'Festa');
  assert.equal(folderName(''), '');
});

test('default title and date: one event, several (first by start), none', () => {
  const day = '2026-11-29';
  const events = [
    ev('a', 'Purċissjoni', '2026-11-29T18:00', '2026-11-29T20:00'),
    ev('b', 'Quddiesa', '2026-11-29T09:30', '2026-11-29T10:30'),
    ev('c', 'Xi ħaġa oħra', '2026-11-30T09:00', '2026-11-30T10:00'),
  ];
  const several = defaultCover({ events, day, folder: '/p/Festa' });
  assert.equal(several.choices.length, 2);
  assert.equal(several.index, 0);
  assert.equal(several.title, 'Quddiesa');
  assert.equal(several.date, "29 ta' Novembru 2026");
  const one = defaultCover({ events: [events[2]], day: '2026-11-30', folder: '/p/Festa' });
  assert.equal(one.choices.length, 1);
  assert.equal(one.title, 'Xi ħaġa oħra');
  const none = defaultCover({ events, day: '2026-12-05', folder: '/p/Festa 2026' });
  assert.deepEqual(none.choices, []);
  assert.equal(none.index, -1);
  assert.equal(none.title, 'Festa 2026');
  assert.equal(none.date, "5 ta' Diċembru 2026");
  assert.equal(defaultCover({ events: [], day: '', folder: '/p/X' }).date, '');
});

test('repeating and all-day events are found on their day', () => {
  const weekly = ev('w', 'Prova', '2026-11-01T20:00', '2026-11-01T21:00', { repeat: { freq: 'weekly', interval: 1 } });
  assert.ok(eventChoices([weekly], '2026-11-29').length === 1, 'every Sunday');
  assert.equal(eventChoices([weekly], '2026-11-30').length, 0);
  const allDay = ev('d', 'Festa', '2026-11-29', '2026-11-30', { allDay: true });
  assert.equal(eventChoices([allDay], '2026-11-29')[0].title, 'Festa');
  assert.equal(eventChoices([allDay], '2026-11-30').length, 0);
  assert.deepEqual(eventChoices(undefined, '2026-11-29'), []);
});

test('text style is repaired', () => {
  assert.deepEqual(cleanTextStyle(null), { pos: 'bottom', color: '#ffffff', size: 'M' });
  assert.deepEqual(cleanTextStyle({ pos: 'top', color: '#FFAA00', size: 'L' }), { pos: 'top', color: '#ffaa00', size: 'L' });
  assert.deepEqual(cleanTextStyle({ pos: 'sideways', color: 'red', size: 'XL' }), { pos: 'bottom', color: '#ffffff', size: 'M' });
});

test('layout: a short title keeps its size, a long one shrinks and wraps to two lines, never more', () => {
  const short = layoutCover({ title: 'Festa', date: "29 ta' Novembru 2026", style: { size: 'M' }, measure });
  assert.equal(short.title.size, TITLE_SIZES.M);
  assert.equal(short.title.lines.length, 1);
  const long = layoutCover({ title: 'Purċissjoni tal-Vara ta’ San Ġorġ Martri', date: 'x', style: { size: 'L' }, measure });
  assert.ok(long.title.lines.length <= 2);
  assert.ok(long.title.size < TITLE_SIZES.L);
  for (const l of long.title.lines) assert.ok(measure(l, long.title.size) <= TEXT_WIDTH + 1e-6);
  assert.ok(long.title.size >= TITLE_MIN);
});

test('layout: the three spots, the date under the title, all inside the square', () => {
  const at = (pos) => layoutCover({ title: 'Festa', date: '1 ta’ Jannar 2026', style: { pos }, measure });
  const [top, mid, bot] = ['top', 'middle', 'bottom'].map(at);
  for (const r of [top, mid, bot]) {
    assert.equal(r.items.at(-1).text, '1 ta’ Jannar 2026');
    assert.ok(r.items.at(-1).y > r.items[0].y, 'date below the title');
    assert.ok(r.items.every((i) => i.x === COVER_SIZE / 2));
  }
  assert.ok(top.items[0].y < mid.items[0].y && mid.items[0].y < bot.items[0].y);
  assert.ok(top.items[0].y - top.items[0].size * 0.56 >= TEXT_MARGIN - 1);
  const last = bot.items.at(-1);
  assert.ok(last.y + last.size * 0.6 <= COVER_SIZE - TEXT_MARGIN + 1);
  // the middle block is centred
  const first = mid.items[0], lastMid = mid.items.at(-1);
  const topEdge = first.y - first.size * 1.12 / 2, bottomEdge = lastMid.y + lastMid.size * 1.2 / 2;
  assert.ok(Math.abs((topEdge + bottomEdge) / 2 - COVER_SIZE / 2) < 3);
});

test('layout: no title or no date still works', () => {
  assert.deepEqual(layoutCover({ title: '', date: '', measure }).items, []);
  const onlyDate = layoutCover({ title: '', date: '5 ta’ Mejju 2026', measure });
  assert.equal(onlyDate.items.length, 1);
  assert.equal(onlyDate.title.lines.length, 0);
  const onlyTitle = layoutCover({ title: 'Festa', date: '', measure });
  assert.equal(onlyTitle.date, null);
  assert.equal(onlyTitle.items.length, 1);
});

test('the file name: Album cover.jpg, then (2), (3), case-insensitive', () => {
  assert.equal(nextCoverName([]), 'Album cover.jpg');
  assert.equal(nextCoverName(['/o/a.jpg', '/o/Album cover.jpg']), 'Album cover (2).jpg');
  assert.equal(nextCoverName(['/o/album cover.JPG', '/o/Album cover (2).jpg']), 'Album cover (3).jpg');
  assert.equal(nextCoverName(['C:\\o\\Album cover.jpg']), 'Album cover (2).jpg');
});
