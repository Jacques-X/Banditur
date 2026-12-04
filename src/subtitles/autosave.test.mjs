import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from './autosave.js';

function setup() {
  let next = 0, pending = new Map(), captures = 0;
  const writes = [], state = { path: 'a', text: 'first' };
  const autosave = createAutosave({
    capture: () => { captures++; return { ...state }; },
    write: value => writes.push(value),
    schedule: fn => { const id = ++next; pending.set(id, fn); return id; },
    cancel: id => pending.delete(id),
  });
  return { autosave, state, writes, pending, captures: () => captures };
}

test('bursts capture once at the deadline, using the latest edits', () => {
  const t = setup();
  t.autosave.request(); t.state.text = 'second'; t.autosave.request();
  assert.equal(t.captures(), 0);
  assert.equal(t.pending.size, 1);
  [...t.pending.values()][0]();
  assert.deepEqual(t.writes, [{ path: 'a', text: 'second' }]);
  assert.equal(t.captures(), 1);
});

test('flush before a switch captures the old document and cancels its timer', () => {
  const t = setup();
  t.autosave.request(); t.state.text = 'last edit'; t.autosave.flush();
  t.state.path = 'b'; t.state.text = 'new'; t.autosave.request(); t.autosave.flush();
  t.autosave.flush();
  assert.equal(t.pending.size, 0);
  assert.deepEqual(t.writes, [{ path: 'a', text: 'last edit' }, { path: 'b', text: 'new' }]);
});
