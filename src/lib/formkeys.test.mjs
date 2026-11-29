import test from 'node:test';
import assert from 'node:assert/strict';
import { keyIntent, required } from './formkeys.js';

test('Esc closes, ⌘↵ and Ctrl+↵ save, nothing else does', () => {
  assert.equal(keyIntent({ key: 'Escape' }), 'close');
  assert.equal(keyIntent({ key: 'Enter', metaKey: true }), 'save');
  assert.equal(keyIntent({ key: 'Enter', ctrlKey: true }), 'save');
  assert.equal(keyIntent({ key: 'Enter' }), null);
  assert.equal(keyIntent({ key: 'Enter', metaKey: true, shiftKey: true }), null);
  assert.equal(keyIntent({ key: 'a', metaKey: true }), null);
  assert.equal(keyIntent(null), null);
});

test('required returns the message only for an empty or blank value', () => {
  assert.equal(required('  ', 'X'), 'X');
  assert.equal(required(undefined, 'X'), 'X');
  assert.equal(required('Festa', 'X'), '');
});
