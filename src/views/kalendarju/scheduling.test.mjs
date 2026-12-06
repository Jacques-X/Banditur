import test from 'node:test';
import assert from 'node:assert/strict';
import { missingForSchedule, isScheduleReady, scheduleRequest, DEFAULT_POST_TIME, submitSchedule } from './scheduling.js';
import { formatOf, typeOfFormat, isPrepared, comingDue, CONTENT_TYPES } from './campaigns.js';
import { cleanSlot } from '../../../backend/api/_lib/event-rules.js';

const base = { id: 's1', title: 'T', day: '2027-01-10', time: '', platforms: ['ig'], category: 'Video', caption: ' Bonġu ', media_url: 'https://drive.google.com/file/d/x/view', media_name: 'a.mp4' };

test('a post is ready to schedule with a caption, a file and a platform', () => {
  assert.deepEqual(missingForSchedule({ platforms: [] }), ['caption', 'file', 'platform']);
  assert.deepEqual(missingForSchedule({ ...base, caption: '  ' }), ['caption']);
  assert.equal(isScheduleReady(base), true);
});

test('the schedule request uses 07:30 when the post has no time, and the media kind from the format', () => {
  assert.equal(DEFAULT_POST_TIME, '07:30');
  const r = scheduleRequest(base);
  assert.deepEqual(r, { slotId: 's1', when: '2027-01-10T07:30', platforms: ['ig'], caption: 'Bonġu', media: { url: base.media_url, name: 'a.mp4', kind: 'video' } });
  assert.equal(scheduleRequest({ ...base, time: '18:00', category: 'Poster' }).when, '2027-01-10T18:00');
  assert.equal(scheduleRequest({ ...base, category: 'Poster' }).media.kind, 'image');
  assert.equal(scheduleRequest({ ...base, caption: '' }), null);
});

test('nothing is sent until the server exists', async () => {
  await assert.rejects(() => submitSchedule(scheduleRequest(base)));
});

test('format comes from the type text; stories are gone from the suggestions', () => {
  assert.equal(formatOf('Reel'), 'video');
  assert.equal(formatOf(' video '), 'video');
  assert.equal(formatOf('POSTER'), 'poster');
  assert.equal(formatOf('Countdown'), 'poster');
  assert.equal(formatOf('Story'), '');
  assert.equal(formatOf(''), '');
  assert.equal(typeOfFormat('video'), 'Video');
  assert.equal(typeOfFormat('poster'), 'Poster');
  assert.equal(CONTENT_TYPES.includes('Story'), false);
});

test('Skedat counts as prepared: it is not late and not "coming due"', () => {
  assert.equal(isPrepared({ status: 'scheduled' }), true);
  assert.equal(isPrepared({ status: 'draft' }), false);
  const s = (status) => ({ status, day: '2027-01-01', due: '', time: '' });
  assert.equal(comingDue([s('scheduled'), s('draft')], '2027-01-02', 3).length, 1);
});

test('slot rules: caption, file link, auto switch and the Skedat status', () => {
  const ok = cleanSlot({ title: 'X', day: '2027-01-10', status: 'scheduled', caption: ' hi ', media_url: 'https://drive.google.com/x', media_name: 'a.mp4', auto: true });
  assert.deepEqual([ok.slot.status, ok.slot.caption, ok.slot.media_url, ok.slot.auto], ['scheduled', 'hi', 'https://drive.google.com/x', true]);
  const plain = cleanSlot({ title: 'X', day: '2027-01-10' });
  assert.deepEqual([plain.slot.caption, plain.slot.media_url, plain.slot.auto], ['', '', false]);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', media_url: 'javascript:alert(1)' }).error);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', media_url: 'http://x.example/a' }).error);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', caption: 'a'.repeat(2201) }).error);
});
