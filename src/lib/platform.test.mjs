import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlatform, setOS, getOS, isWindows, isMac, modKey, modLabel, keys, fileManager, revealLabel, computer } from './platform.js';
import { keyIntent } from './formkeys.js';
import { MD, AW, UPD } from '../strings.js';

beforeEach(() => setOS('macos'));

test('parsePlatform: os first, id second, unknown (old core) is macOS', () => {
  assert.equal(parsePlatform({ id: 'windows-x86_64', os: 'windows' }), 'windows');
  assert.equal(parsePlatform({ id: 'linux-x86_64' }), 'linux');
  assert.equal(parsePlatform({ id: 'macos-aarch64', os: 'macos' }), 'macos');
  assert.equal(parsePlatform(null), 'macos');
  assert.equal(parsePlatform({ os: 'plan9' }), 'macos');
});

test('modKey: ⌘ on a Mac (Ctrl stays accepted), Ctrl only on Windows (the Windows key is not a modifier)', () => {
  assert.equal(modKey({ metaKey: true }), true);
  assert.equal(modKey({ ctrlKey: true }), true);
  assert.equal(modKey({}), false);
  assert.equal(modKey(null), false);
  setOS('windows');
  assert.equal(modKey({ ctrlKey: true }), true);
  assert.equal(modKey({ metaKey: true }), false);
  assert.equal(modKey({}), false);
});

test('labels: ⌘ ↔ Ctrl+', () => {
  assert.equal(modLabel(), '⌘');
  assert.equal(keys('⌘K'), '⌘K');
  assert.equal(keys('⇧⌘Z'), '⇧⌘Z');
  setOS('windows');
  assert.equal(modLabel(), 'Ctrl+');
  assert.equal(keys('⌘K'), 'Ctrl+K');
  assert.equal(keys('⇧⌘Z'), 'Ctrl+Shift+Z');
  assert.equal(keys('⌘,'), 'Ctrl+,');
  assert.equal(keys('⌘↵'), 'Ctrl+↵');
  assert.equal(keys('Esc'), 'Esc');
  assert.equal(keys('Undo (⌘Z) jew ⌘S'), 'Undo (Ctrl+Z) jew Ctrl+S');
  assert.equal(isWindows() && !isMac(), true);
  assert.equal(getOS(), 'windows');
});

test('words: Finder ↔ Explorer, "dan il-Mac" ↔ "dan il-kompjuter"', () => {
  assert.equal(fileManager(), 'Finder');
  assert.equal(revealLabel(), 'Uri fil-Finder');
  assert.equal(AW.reveal, 'Uri fil-Finder');
  assert.match(MD.help, /dan il-Mac/);
  setOS('windows');
  assert.equal(fileManager(), 'Explorer');
  assert.equal(revealLabel(), 'Uri fl-Explorer');
  assert.equal(AW.reveal, 'Uri fl-Explorer');
  assert.match(AW.compareFailed, /fl-Explorer/);
  assert.equal(computer(), 'dan il-kompjuter');
  assert.doesNotMatch(MD.help, /Mac|Finder/);
  assert.doesNotMatch(MD.tx_need, /Mac/);
  assert.match(UPD.confirm_core, /jinstalla/);
  assert.match(AW.unavailable, /fuq Windows/);
});

test('every ⌘ in the shared strings turns into Ctrl on Windows', () => {
  setOS('windows');
  for (const text of [AW.explain, MD.help, MD.tx_need, UPD.confirm_core]) assert.ok(!text.includes('⌘') && !text.includes('Finder'));
});

test('keyIntent follows the platform', () => {
  assert.equal(keyIntent({ key: 'Enter', metaKey: true }), 'save');
  assert.equal(keyIntent({ key: 'Enter', ctrlKey: true }), 'save');
  setOS('windows');
  assert.equal(keyIntent({ key: 'Enter', ctrlKey: true }), 'save');
  assert.equal(keyIntent({ key: 'Enter', metaKey: true }), null);
  assert.equal(keyIntent({ key: 'Escape' }), 'close');
});
