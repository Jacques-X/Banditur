import test from 'node:test';
import assert from 'node:assert/strict';
import { TOP, GROUPS, itemActive, activeGroup } from './nav-sections.js';

const all = () => [...TOP, ...GROUPS.flatMap((g) => g.items)];

test('three groups: Admin, Video, Photo', () => {
  assert.deepEqual(GROUPS.map((g) => g.id), ['admin', 'video', 'photo']);
});

test('every page is listed once, and all of them have a description', () => {
  const ids = all().map((i) => `${i.kind}:${i.id}`);
  assert.equal(new Set(ids).size, ids.length);
  for (const i of all()) assert.ok(i.desc, i.id);
});

test('every tool from before is still reachable', () => {
  const tools = all().filter((i) => i.kind === 'tool').map((i) => i.id).sort();
  assert.deepEqual(tools, ['awdjo', 'isfond', 'murtali', 'ordna', 'posts', 'ritratti', 'traskrittura', 'youtube']);
  assert.ok(all().some((i) => i.id === 'kalendarju') && all().some((i) => i.id === 'xoghol') && all().some((i) => i.id === 'brand'));
});

test('shortcut digits are unique and keep their old meaning', () => {
  const keyed = all().filter((i) => i.key);
  assert.equal(new Set(keyed.map((i) => i.key)).size, keyed.length);
  assert.deepEqual(Object.fromEntries(keyed.map((i) => [i.id, i.key])), { kalendarju: '1', xoghol: '2', traskrittura: '3', posts: '4', ritratti: '5', youtube: '6' });
});

test('the group holding the open page', () => {
  assert.equal(activeGroup({ view: 'xoghol' }), 'admin');
  assert.equal(activeGroup({ view: 'brand' }), 'admin');
  assert.equal(activeGroup({ view: 'studio', tool: 'murtali' }), 'video');
  assert.equal(activeGroup({ view: 'studio', tool: 'youtube' }), 'video');
  assert.equal(activeGroup({ view: 'studio', tool: 'ritratti' }), 'photo');
  assert.equal(activeGroup({ view: 'studio', tool: 'posts' }), 'photo');
  assert.equal(activeGroup({ view: 'kalendarju' }), null);
  assert.equal(activeGroup({ view: 'home' }), null);
  assert.equal(activeGroup({ view: 'settings' }), null);
  assert.ok(itemActive({ kind: 'tool', id: 'posts' }, { view: 'studio', tool: 'posts' }));
  assert.ok(!itemActive({ kind: 'tool', id: 'posts' }, { view: 'studio', tool: 'murtali' }));
});
