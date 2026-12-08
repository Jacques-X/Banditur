import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, BACKEND_PAGES, itemActive, activeSection } from './nav-sections.js';

test('three sections, each page in exactly one', () => {
  assert.deepEqual(SECTIONS.map((s) => s.id), ['social', 'studio']);
  const ids = SECTIONS.flatMap((s) => s.items.map((i) => `${i.kind}:${i.id}`));
  assert.equal(new Set(ids).size, ids.length);
});

test('Soċjali holds the Website and Screen pages', () => {
  assert.deepEqual(SECTIONS.find((s) => s.id === 'social').items.filter((i) => i.kind === 'backend').map((i) => i.id), BACKEND_PAGES);
});

test('shortcut digits are unique and the Studio keys stay ⌘3–⌘6', () => {
  const keyed = SECTIONS.flatMap((s) => s.items).filter((i) => i.key);
  assert.equal(new Set(keyed.map((i) => i.key)).size, keyed.length);
  assert.deepEqual(Object.fromEntries(keyed.map((i) => [i.id, i.key])), { kalendarju: '1', xoghol: '2', traskrittura: '3', posts: '4', ritratti: '5', youtube: '6' });
});

test('Pjana (the Xogħol boards and Gantt) is a page of Soċjali', () => {
  const social = SECTIONS.find((s) => s.id === 'social');
  assert.deepEqual(social.items.filter((i) => i.id === 'xoghol').map((i) => i.label), ['Pjana']);
});

test('the section holding the open page is the active one', () => {
  assert.equal(activeSection({ view: 'kalendarju' }), 'social');
  assert.equal(activeSection({ view: 'xoghol' }), 'social');
  assert.equal(activeSection({ view: 'studio', tool: 'posts' }), 'social');
  assert.equal(activeSection({ view: 'studio', tool: 'murtali' }), 'studio');
  assert.equal(activeSection({ view: 'backend', backendPart: 'screen' }), 'social');
  assert.equal(activeSection({ view: 'home' }), null);
  assert.equal(activeSection({ view: 'settings' }), null);
  assert.ok(itemActive({ kind: 'backend', id: 'website' }, { view: 'backend', backendPart: 'website' }));
  assert.ok(!itemActive({ kind: 'backend', id: 'website' }, { view: 'backend', backendPart: 'screen' }));
});

test('Brand guide is a Soċjali page without a shortcut', () => {
  const brand = SECTIONS.find((s) => s.id === 'social').items.find((i) => i.id === 'brand');
  assert.equal(brand.kind, 'view');
  assert.equal(brand.key, undefined);
  assert.equal(activeSection({ view: 'brand' }), 'social');
});

test("a section's home page counts as being in that section", () => {
  assert.equal(activeSection({ view: 'section', section: 'studio' }), 'studio');
  assert.equal(activeSection({ view: 'section', section: 'social' }), 'social');
  assert.equal(activeSection({ view: 'section', section: 'nonsense' }), null);
});

test('every page has a one-line description for the section home cards, and every section a blurb', () => {
  for (const sec of SECTIONS) {
    assert.ok(sec.blurb, sec.id);
    for (const i of sec.items) assert.ok(i.desc, i.id);
  }
});
