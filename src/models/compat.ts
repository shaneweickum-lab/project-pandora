import { DTYPE_BYTES } from './hf';
import type { Assessment, DeviceCaps, Dtype, ModelInfo } from './types';

/**
 * Decoder-only architectures this build treats as likely runnable by Transformers.js.
 * tests/models.test.ts cross-checks this list against the installed library's own mapping,
 * so it cannot silently drift into fabricated compatibility.
 */
export const SUPPORTED_MODEL_TYPES = ['llama', 'qwen2', 'qwen3', 'gemma', 'gemma2', 'gemma3_text', 'phi', 'phi3', 'mistral', 'smollm3', 'olmo', 'olmo2', 'granite', 'stablelm', 'gpt2', 'gpt_neox', 'opt'];
export const MIN_PARAMS = 200e6, MAX_PARAMS = 4e9;
const MB = 1024 * 1024;

export function assessModel(m: ModelInfo, dev: DeviceCaps): Assessment {
  const reasons: string[] = [], guidance: string[] = [];
  let status: Assessment['status'] = 'compatible'; let runtime: Assessment['runtime'] = 'none';
  const bad = (r: string) => { reasons.push(r); status = 'incompatible'; };
  const warn = (r: string) => { reasons.push(r); if (status === 'compatible') status = 'conditional'; };

  if (m.gated) bad('Repository is gated (needs an access token); the browser cannot download it anonymously.');
  if (!m.hasTokenizer) bad('No tokenizer.json found.');
  if (!m.hasChatTemplate) warn('No chat template in tokenizer_config; prompts would need a manual template.');
  if (m.tuning === 'base') warn('Appears to be a base (not instruction-tuned) model; structured decisions are likely unreliable.');
  if (m.modelType && !SUPPORTED_MODEL_TYPES.includes(m.modelType)) bad(`Architecture "${m.modelType}" is not in this build's supported list.`);
  if (!m.modelType) warn('Architecture could not be read from the repository.');

  const inRange = m.params !== null && m.params >= MIN_PARAMS && m.params <= MAX_PARAMS;
  if (m.params === null) warn('Parameter count is not published; the 200M-4B range cannot be verified.');
  else if (!inRange) warn(`${(m.params / 1e9).toFixed(2)}B parameters is outside the supported 200M-4B experiment range.`);

  if (m.formats.onnx) {
    runtime = 'transformers.js';
    if (!dev.wasm && !dev.webgpu) bad('Neither WebGPU nor WebAssembly is available on this device.');
    else if (!dev.webgpu) warn('WebGPU is unavailable; only the slower WASM backend could run this model.');
  } else if (m.formats.mlc) {
    runtime = 'webllm'; warn('MLC/WebLLM package detected. It only runs if its compiled model library is registered with WebLLM; no WebLLM adapter is wired into this build yet.');
    status = 'incompatible';
  } else {
    runtime = 'none'; bad('No ONNX weights (onnx/model*.onnx) in this repository.');
    if (m.formats.gguf) guidance.push('GGUF files cannot execute through browser WebGPU here. Look for an ONNX build (often under onnx-community/), or convert the source model to ONNX.');
    if (m.formats.safetensors || m.formats.pytorch) guidance.push('Safetensors/PyTorch weights must be converted to ONNX first (for example with Hugging Face Optimum or the Transformers.js conversion script), then published or imported as an ONNX repository.');
    if (!guidance.length) guidance.push('Find an ONNX variant of this model, or convert it to ONNX.');
  }

  const options = m.variants.map(v => {
    const weights = m.params ? Math.max(v.modelBytes, m.params * DTYPE_BYTES[v.dtype]) : v.modelBytes;
    const runtimeMemoryBytes = Math.round(weights * 1.25 + 200 * MB);
    const cap = dev.deviceMemoryGB ? dev.deviceMemoryGB * 1024 * MB * 0.5 : undefined;
    const fit: 'ok' | 'tight' | 'too-large' | 'unknown' = cap === undefined ? 'unknown' : runtimeMemoryBytes > cap ? 'too-large' : runtimeMemoryBytes > cap * 0.6 ? 'tight' : 'ok';
    return { dtype: v.dtype as Dtype, downloadBytes: v.modelBytes + m.sidecarBytes, runtimeMemoryBytes, fit };
  }).sort((a, b) => a.downloadBytes - b.downloadBytes);
  if (status !== 'incompatible' && options.length && options.every(o => o.fit === 'too-large')) warn('Every variant exceeds the estimated memory budget for this device.');
  return { status, runtime, reasons, guidance, inRange, options, structuredOutput: 'untested' };
}
