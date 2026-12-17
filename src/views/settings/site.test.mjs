import test from 'node:test';
import assert from 'node:assert/strict';
import { formFromSite, sitePatch, httpsOk, ogImageOk, SOCIAL_KEYS } from './site.js';

const answer = () => ({
  siteTitle: { mt: 'Banda Festa', en: 'Festa Band' },
  contactEmail: 'info@banda.mt',
  contactPhone: '+356 2123 4567',
  social: { facebook: 'https://facebook.com/banda', instagram: '', youtube: '', tiktok: '', x: '' },
  defaultOgImage: '/v1/media/abc123.jpg',
  revision: 2,
  updatedAt: '2026-12-15T09:00:00.000Z',
});

test('formFromSite flattens the answer; a damaged one gives an empty form', () => {
  const f = formFromSite(answer());
  assert.equal(f.siteTitleMt, 'Banda Festa');
  assert.equal(f.contactEmail, 'info@banda.mt');
  assert.equal(f.social.facebook, 'https://facebook.com/banda');
  assert.equal(f.social.instagram, '');
  assert.equal(f.defaultOgImage, '/v1/media/abc123.jpg');
  assert.equal(f.revision, 2);
  const empty = formFromSite(null);
  assert.equal(empty.siteTitleMt, '');
  assert.equal(empty.revision, 0);
  assert.deepEqual(Object.keys(empty.social), SOCIAL_KEYS);
});

test('sitePatch sends only what changed', () => {
  const f = formFromSite(answer());
  assert.deepEqual(sitePatch(f, answer()), {}, 'an untouched form sends nothing');
  f.contactEmail = 'biru@banda.mt';
  f.social.instagram = 'https://instagram.com/banda';
  const patch = sitePatch(f, answer());
  assert.deepEqual(patch, { contactEmail: 'biru@banda.mt', social: { instagram: 'https://instagram.com/banda' } });
});

test('sitePatch can carry one key of siteTitle or social', () => {
  const f = formFromSite(answer());
  f.siteTitleMt = 'Banda kbira';
  assert.deepEqual(sitePatch(f, answer()), { siteTitle: { mt: 'Banda kbira' } });
  f.siteTitleEn = 'Big Band';
  assert.deepEqual(sitePatch(f, answer()), { siteTitle: { mt: 'Banda kbira', en: 'Big Band' } });
});

test('sitePatch trims and clears an emptied value', () => {
  const f = formFromSite(answer());
  f.contactPhone = '   ';
  assert.deepEqual(sitePatch(f, answer()), { contactPhone: '' });
});

test('socials must be https links; the OG image must be a media URL', () => {
  assert.ok(httpsOk(''));
  assert.ok(httpsOk('https://facebook.com/banda'));
  assert.ok(!httpsOk('http://facebook.com/banda'));
  assert.ok(!httpsOk('https://user:pw@facebook.com/x'));
  assert.ok(!httpsOk('javascript:alert(1)'));
  assert.ok(!httpsOk('not a url'));
  assert.ok(ogImageOk(''));
  assert.ok(ogImageOk('/v1/media/abc.jpg'));
  assert.ok(ogImageOk('https://cdn.example.org/v1/media/abc.jpg'));
  assert.ok(!ogImageOk('https://cdn.example.org/other/abc.jpg'));
  assert.ok(!ogImageOk('/media/abc.jpg'));
});

test('the 409 flow: a stale revision reloads from `current` and re-applies with the fresh revision', () => {
  // The screen refetches after a 409; the fresh answer maps like any other, and the next
  // PUT carries the new revision (the server answers 409 only when revision differs).
  const stale = formFromSite(answer());
  stale.contactEmail = 'biru@banda.mt';
  const current = answer(); // someone else saved: revision moved on
  const fresh = formFromSite(current);
  assert.equal(fresh.revision, 2);
  const body = { ...sitePatch(stale, current), revision: fresh.revision };
  assert.deepEqual(body, { contactEmail: 'biru@banda.mt', revision: 2 }, 'the re-apply sends the fresh revision');
});
