import test from 'node:test';
import assert from 'node:assert/strict';
import { isYouTubeUrl, fieldAction, durationLabel, cleanResults } from './query.js';

test('isYouTubeUrl compares the real host', () => {
  assert.equal(isYouTubeUrl('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(isYouTubeUrl(' https://youtu.be/abc '), true);
  assert.equal(isYouTubeUrl('https://music.youtube.com/watch?v=abc'), true);
  assert.equal(isYouTubeUrl('http://m.youtube.com/watch?v=abc'), true);
  assert.equal(isYouTubeUrl('https://youtube.com.attacker.example/x'), false);
  assert.equal(isYouTubeUrl('https://attacker.example/?x=youtube.com'), false);
  assert.equal(isYouTubeUrl('ftp://youtube.com/x'), false);
  assert.equal(isYouTubeUrl('marċ funebri'), false);
  assert.equal(isYouTubeUrl(undefined), false);
});

test('fieldAction: link → download, words → search, nothing → empty', () => {
  assert.equal(fieldAction('https://youtu.be/abc'), 'download');
  assert.equal(fieldAction('Marċ funebri banda'), 'search');
  assert.equal(fieldAction('   '), 'empty');
});

test('durationLabel', () => {
  assert.equal(durationLabel(212), '3:32');
  assert.equal(durationLabel(3725), '1:02:05');
  assert.equal(durationLabel(0), '');
  assert.equal(durationLabel(null), '');
});

test('cleanResults keeps YouTube links only and fills the gaps', () => {
  const r = cleanResults([
    { id: 'a', title: 'T', channel: 'C', duration_s: 61.4, thumbnail: 'https://i.ytimg.com/a.jpg', url: 'https://www.youtube.com/watch?v=a' },
    { id: 'b', url: 'https://www.youtube.com/watch?v=b', thumbnail: 'javascript:1' },
    { id: 'c', url: 'https://evil.example/watch?v=c' },
    null,
  ]);
  assert.equal(r.length, 2);
  assert.equal(r[0].duration_s, 61);
  assert.equal(r[1].thumbnail, '');
  assert.equal(r[1].title, 'https://www.youtube.com/watch?v=b');
  assert.deepEqual(cleanResults('nope'), []);
});
