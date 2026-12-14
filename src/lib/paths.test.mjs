import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basename, dirname, join, stem, ext, parentName, sepOf } from './paths.js';
import { setOS } from './platform.js';

test('basename: both separators, trailing separator, empty', () => {
  assert.equal(basename('/a/b/clip.mp4'), 'clip.mp4');
  assert.equal(basename('C:\\Users\\Jo\\clip.mp4'), 'clip.mp4');
  assert.equal(basename('C:\\Users\\Jo\\Shoot\\'), 'Shoot');
  assert.equal(basename('/a/b/'), 'b');
  assert.equal(basename('clip.mp4'), 'clip.mp4');
  assert.equal(basename(''), '');
  assert.equal(basename(null), '');
});

test('dirname: both separators and roots', () => {
  assert.equal(dirname('/a/b/clip.mp4'), '/a/b');
  assert.equal(dirname('C:\\Users\\Jo\\clip.mp4'), 'C:\\Users\\Jo');
  assert.equal(dirname('C:\\clip.mp4'), 'C:\\');
  assert.equal(dirname('/clip.mp4'), '/');
  assert.equal(dirname('clip.mp4'), '');
  assert.equal(dirname('/a/b/'), '/a');
  assert.equal(dirname('\\\\server\\share\\x.mp4'), '\\\\server\\share');
});

test('join uses the separator the path shows, else the platform', () => {
  setOS('macos');
  assert.equal(join('/a/b', 'c.jpg'), '/a/b/c.jpg');
  assert.equal(join('/a/b/', '/c.jpg'), '/a/b/c.jpg');
  assert.equal(join('C:\\a\\b', 'c.jpg'), 'C:\\a\\b\\c.jpg');
  assert.equal(join('C:\\a\\b\\', 'c', 'd.jpg'), 'C:\\a\\b\\c\\d.jpg');
  assert.equal(join('', 'c.jpg'), 'c.jpg');
  assert.equal(join('a', 'b'), 'a/b');
  setOS('windows');
  assert.equal(join('a', 'b'), 'a\\b');
  assert.equal(join('/a', 'b'), '/a/b');
  setOS('macos');
});

test('stem, ext, parentName, sepOf', () => {
  assert.equal(stem('C:\\x\\clip.final.MP4'), 'clip.final');
  assert.equal(ext('C:\\x\\CLIP.MP4'), 'mp4');
  assert.equal(ext('/x.y/clip'), '');
  assert.equal(parentName('D:\\Shoot\\IMG.jpg'), 'Shoot');
  assert.equal(parentName('/a/Shoot/IMG.jpg'), 'Shoot');
  assert.equal(sepOf('C:\\a'), '\\');
  assert.equal(sepOf('/a'), '/');
});

test('fileUrl makes file:// URLs for both kinds of path', async () => {
  const { fileUrl } = await import('./paths.js');
  assert.equal(fileUrl('/a/b c.mp4'), 'file:///a/b%20c.mp4');
  assert.equal(fileUrl('C:\\Clips\\x.mp4'), 'file:///C:/Clips/x.mp4');
});
