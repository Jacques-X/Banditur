import test from 'node:test';
import assert from 'node:assert/strict';
import { countFiles, sourceOf, planRun, jpgFolderOf } from './plan.js';

test('counting RAW and image files', () => {
  assert.deepEqual(countFiles(['/a/1.ARW', '/a/1.JPG', '/a/2.cr3', '/a/v.mp4', '/a/x.png']), { raw: 2, images: 2 });
  assert.deepEqual(countFiles([]), { raw: 0, images: 0 });
});

test('which files a run uses', () => {
  assert.equal(sourceOf({ raw: 3, images: 0 }), 'raw');
  assert.equal(sourceOf({ raw: 0, images: 3 }), 'jpg');
  assert.equal(sourceOf({ raw: 3, images: 3 }), 'raw');
  assert.equal(sourceOf({ raw: 3, images: 3 }, 'jpg'), 'jpg');
  assert.equal(sourceOf({ raw: 0, images: 0 }), null);
});

const base = { input: '/p/Festa', output: '/p/Festa-riżultat', quality: 85, maxDim: 2048, watermarkId: 'pack/ganni' };

test('a JPG folder is one watermark step', () => {
  const r = planRun({ ...base, counts: { raw: 0, images: 4 }, watermark: true, dedupe: true });
  assert.equal(r.steps.length, 1);
  assert.equal(r.steps[0].cmd, 'process_images');
  assert.deepEqual(r.steps[0].args, {
    inputDir: '/p/Festa', outputDir: '/p/Festa-riżultat', watermarkId: 'pack/ganni', watermark: true, quality: 85, maxDim: 2048,
    skipDuplicates: true, minSharpness: null, autoBright: false, source: 'jpg',
  });
});

test('RAW with nothing else asked converts straight into the output folder', () => {
  const r = planRun({ ...base, counts: { raw: 4, images: 0 }, watermark: false, dedupe: false });
  assert.deepEqual(r.steps, [{ kind: 'raw', cmd: 'convert_raw_batch', args: { inputDir: '/p/Festa', outputDir: '/p/Festa-riżultat', quality: 85, maxDim: 2048 } }]);
  assert.equal(r.keptJpg, undefined);
});

test('RAW with a watermark is one step straight from the RAW files', () => {
  const r = planRun({ ...base, counts: { raw: 4, images: 0 }, watermark: true });
  assert.equal(r.keptJpg, undefined);
  assert.deepEqual(r.steps.map((s) => s.cmd), ['process_images']);
  assert.equal(r.steps[0].args.inputDir, '/p/Festa');
  assert.equal(r.steps[0].args.source, 'raw');
  assert.equal(r.steps[0].args.quality, 85);
});

test('RAW with a watermark and "keep the JPGs" converts to <folder>-jpg first, then watermarks from there', () => {
  const r = planRun({ ...base, counts: { raw: 4, images: 0 }, watermark: true, keepJpg: true });
  assert.equal(r.keptJpg, '/p/Festa-jpg');
  assert.deepEqual(r.steps.map((s) => s.cmd), ['convert_raw_batch', 'process_images']);
  assert.deepEqual(r.steps[0].args, { inputDir: '/p/Festa', outputDir: '/p/Festa-jpg', quality: 95, maxDim: 0 });
  assert.equal(r.steps[1].args.inputDir, '/p/Festa-jpg');
  assert.equal(r.steps[1].args.source, 'jpg');
  assert.equal(r.steps[1].args.outputDir, '/p/Festa-riżultat');
});

test('a mixed folder uses what was chosen; empty input and empty folders are errors', () => {
  assert.equal(planRun({ ...base, counts: { raw: 2, images: 2 }, use: 'jpg', watermark: true }).steps[0].args.inputDir, '/p/Festa');
  assert.ok(planRun({ ...base, input: '' }).error);
  assert.ok(planRun({ ...base, counts: { raw: 0, images: 0 } }).error);
  assert.equal(planRun({ ...base, output: '', counts: { raw: 0, images: 1 } }).steps[0].args.outputDir, '/p/Festa-riżultat');
  assert.equal(jpgFolderOf('/p/Festa/'), '/p/Festa-jpg');
});

test('blur: sensitivity becomes a limit, RAW is not converted straight any more', () => {
  const r = planRun({ ...base, counts: { raw: 0, images: 4 }, watermark: false, dedupe: false, blur: 'strict' });
  assert.equal(r.steps[0].args.minSharpness, 90);
  assert.equal('blurryFiles' in r.steps[0].args, false);
  assert.equal(planRun({ ...base, counts: { raw: 0, images: 4 }, watermark: false, dedupe: false, blur: null }).steps[0].args.minSharpness, null);
  const raw = planRun({ ...base, counts: { raw: 5, images: 0 }, watermark: false, dedupe: false, blur: 'normal' });
  assert.equal(raw.steps.length, 1); // RAW goes straight through the filter
  assert.equal(raw.steps[0].args.minSharpness, 45);
  assert.equal(raw.steps[0].args.source, 'raw');
});

test('auto-brightness is passed on, and RAW with it goes through the processing step', () => {
  assert.equal(planRun({ ...base, counts: { raw: 0, images: 3 }, watermark: false, bright: true }).steps[0].args.autoBright, true);
  assert.equal(planRun({ ...base, counts: { raw: 0, images: 3 }, watermark: false }).steps[0].args.autoBright, false);
  const raw = planRun({ ...base, counts: { raw: 4, images: 0 }, watermark: false, bright: true });
  assert.deepEqual(raw.steps.map((s) => s.cmd), ['process_images']);
  assert.equal(raw.steps[0].args.source, 'raw');
});

import { photoCount, runLabel, previewFiles } from './plan.js';

test('photoCount follows Maltese counting', () => {
  assert.equal(photoCount(1), '1 ritratt');
  assert.equal(photoCount(5), '5 ritratti');
  assert.equal(photoCount(24), '24 ritratt');
});

test('runLabel names the count; queued and empty fall back', () => {
  assert.equal(runLabel({ count: 24 }), 'Ipproċessa 24 ritratt');
  assert.equal(runLabel({ count: 3, convertOnly: true }), 'Ikkonverti 3 ritratti għal JPG');
  assert.equal(runLabel({ count: 0 }), 'Ipproċessa r-ritratti');
  assert.equal(runLabel({ count: 9, queued: true }), 'Żid fil-queue');
});

test('previewFiles takes the first files of the kind in use', () => {
  const files = ['/a/1.ARW', '/a/2.JPG', '/a/3.arw', '/a/4.png', '/a/5.txt'];
  assert.deepEqual(previewFiles(files, 'raw'), ['/a/1.ARW', '/a/3.arw']);
  assert.deepEqual(previewFiles(files, 'jpg', 1), ['/a/2.JPG']);
});

test('with a culling grid the run is process_images with the frozen choices', () => {
  const cull = { include: ['/p/Festa/a.ARW', '/p/Festa/b.ARW'], rejected: ['c.ARW'], gamma: { 'a.ARW': 0.7 } };
  // RAW, nothing else asked: still process_images (convert_raw_batch cannot take a list)
  const r = planRun({ ...base, counts: { raw: 3, images: 0 }, watermark: false, dedupe: true, blur: 'normal', cull });
  assert.deepEqual(r.steps.map((s) => s.cmd), ['process_images']);
  const a = r.steps[0].args;
  assert.deepEqual(a.includeFiles, cull.include);
  assert.equal(a.skipDuplicates, false);
  assert.equal(a.minSharpness, null);
  assert.deepEqual(a.gamma, { 'a.ARW': 0.7 });
  assert.deepEqual(a.rejected, ['c.ARW']);
  assert.equal(a.source, 'raw');
  // no manual brightness / no rejects: the keys are left out
  const plain = planRun({ ...base, counts: { raw: 0, images: 2 }, watermark: false, cull: { include: ['/p/Festa/a.jpg'], rejected: [], gamma: {} } });
  assert.equal('gamma' in plain.steps[0].args, false);
  assert.equal('rejected' in plain.steps[0].args, false);
  // a run without a scan stays as before
  assert.equal('includeFiles' in planRun({ ...base, counts: { raw: 0, images: 2 }, watermark: false }).steps[0].args, false);
  assert.ok(planRun({ ...base, counts: { raw: 0, images: 2 }, cull: { include: [], rejected: [], gamma: {} } }).error);
});

test('culling with "keep the JPGs" points the second step at the converted files', () => {
  const cull = { include: ['/p/Festa/a.ARW'], rejected: [], gamma: { 'a.ARW': 0.8 } };
  const r = planRun({ ...base, counts: { raw: 2, images: 0 }, watermark: true, keepJpg: true, cull });
  assert.deepEqual(r.steps[1].args.includeFiles, ['/p/Festa-jpg/a.jpg']);
  assert.deepEqual(r.steps[1].args.gamma, { 'a.jpg': 0.8 });
});

test('warmth and contrast go to process_images by file name, and follow the renamed files', () => {
  const cull = { include: ['/p/Festa/a.ARW'], rejected: [], gamma: {}, warm: { 'a.ARW': 20 }, contrast: { 'a.ARW': -10 } };
  const direct = planRun({ ...base, counts: { raw: 2, images: 0 }, watermark: false, cull }).steps[0].args;
  assert.deepEqual(direct.warm, { 'a.ARW': 20 });
  assert.deepEqual(direct.contrast, { 'a.ARW': -10 });
  assert.equal('gamma' in direct, false);
  const kept = planRun({ ...base, counts: { raw: 2, images: 0 }, watermark: true, keepJpg: true, cull }).steps[1].args;
  assert.deepEqual(kept.warm, { 'a.jpg': 20 });
  assert.deepEqual(kept.contrast, { 'a.jpg': -10 });
  // none: the keys are left out
  const none = planRun({ ...base, counts: { raw: 0, images: 2 }, watermark: false, cull: { include: ['/p/Festa/a.jpg'], rejected: [], gamma: {} } }).steps[0].args;
  assert.equal('warm' in none, false);
  assert.equal('contrast' in none, false);
});

test('Windows folders: the kept JPGs and their names follow the backslash', () => {
  const cull = { include: ['D:\\Foto\\Festa\\a.ARW'], rejected: [], gamma: { 'a.ARW': 0.8 } };
  const r = planRun({ ...base, input: 'D:\\Foto\\Festa', output: '', counts: { raw: 2, images: 0 }, watermark: true, keepJpg: true, cull });
  assert.equal(r.keptJpg, 'D:\\Foto\\Festa-jpg');
  assert.deepEqual(r.steps[1].args.includeFiles, ['D:\\Foto\\Festa-jpg\\a.jpg']);
  assert.deepEqual(r.steps[1].args.gamma, { 'a.jpg': 0.8 });
  assert.equal(r.steps[1].args.outputDir, 'D:\\Foto\\Festa-riżultat');
});
