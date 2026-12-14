// What the installed engine can do on this computer, and what the interface does about it. Pure; the state and
// the loading are in capabilities.svelte.js. Command: `engine_capabilities` →
// { asr: "mlx" | "ct2", device: "metal" | "cuda" | "cpu", awdjo: bool, matte: bool, detail: string }. `detail` is the
// engine's reason when onnxruntime cannot be used ('' otherwise). It fails when an installed engine does not answer: that is "unknown" (null), and the interface then behaves as it always did (everything offered).

/** The command's answer → a clean object, or null when it is not an answer. */
export function parseCapabilities(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const asr = raw.asr === 'ct2' ? 'ct2' : raw.asr === 'mlx' ? 'mlx' : '';
  const device = ['metal', 'cuda', 'cpu'].includes(raw.device) ? raw.device : '';
  return { asr, device, awdjo: raw.awdjo === true, matte: raw.matte === true, detail: typeof raw.detail === 'string' ? raw.detail : '' };
}

/** Unknown capabilities (no engine, old core) allow everything: only an explicit `false` hides a tool. */
export const awdjoAvailable = (caps) => !caps || caps.awdjo !== false;
export const matteAvailable = (caps) => !caps || caps.matte !== false;

const DEVICE = { cuda: 'CUDA', cpu: 'CPU', metal: 'Metal' };
/** "CUDA" / "CPU" / "Metal", or '' when unknown. */
export const deviceLabel = (caps) => DEVICE[caps?.device] || '';

/** The Video tab's parts the user can really use now. */
export const usableParts = (parts, caps) => parts.filter((p) => p !== 'awdjo' || awdjoAvailable(caps));

/** Where to open when asked for `tool` while Awdjo cannot run: never Awdjo from "last used" or a saved screen. */
export const screenFor = (id, caps) => (id === 'awdjo' && !awdjoAvailable(caps) ? 'traskrittura' : id);
