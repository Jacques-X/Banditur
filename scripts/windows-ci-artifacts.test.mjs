import assert from 'node:assert/strict';
import test from 'node:test';
import { windowsArtifacts } from './windows-ci-artifacts.mjs';

test('Windows artifacts follow Windows build inputs independently', () => {
  assert.deepEqual(windowsArtifacts(['sidecar/awdjo.py']), { engine: true, installer: false });
  assert.deepEqual(windowsArtifacts(['src/views/Awdjo.svelte']), { engine: false, installer: true });
  assert.deepEqual(windowsArtifacts(['src-tauri/tauri.windows.conf.json']), { engine: false, installer: true });
  assert.deepEqual(windowsArtifacts(['src-tauri/binaries/transcribe-aarch64-apple-darwin']), { engine: false, installer: false });
  assert.deepEqual(windowsArtifacts(['sidecar/requirements.txt', 'sidecar/test_awdjo.py', 'src/lib/video-parts.test.mjs', 'README.md']),
    { engine: false, installer: false });
});

test('Windows artifacts include shared setup changes and safe fallbacks', () => {
  assert.deepEqual(windowsArtifacts(['.github/actions/engine-python/action.yml']), { engine: true, installer: false });
  assert.deepEqual(windowsArtifacts(['.github/workflows/ci.yml']), { engine: true, installer: true });
  assert.deepEqual(windowsArtifacts(null), { engine: true, installer: true });
  assert.deepEqual(windowsArtifacts([], { manual: true }), { engine: true, installer: true });
  assert.deepEqual(windowsArtifacts(null, { manual: false }), { engine: false, installer: false });
});
