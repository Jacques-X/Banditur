// CI entry point for the same environment setup used by build:local.
import { fileURLToPath } from 'node:url';
import { ensurePythonEnv, realPythonEnv } from './lib/python-env.mjs';

const root = process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url));
const log = (message) => console.log(message);
const steps = realPythonEnv(root, { log });

try {
  await ensurePythonEnv({ root, steps, log });
  if (process.platform === 'win32' && process.env.REQUIRE_CUDA === 'true') {
    const providers = steps.onnxProviders();
    if (!providers.includes('CUDAExecutionProvider'))
      throw new Error(`The release requires ONNX Runtime's CUDAExecutionProvider. Found: ${providers.join(', ')}.`);
    log(`ONNX Runtime providers: ${providers.join(', ')}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
