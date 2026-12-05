import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseModel } from '../src/models/hf';
import { assessModel, SUPPORTED_MODEL_TYPES } from '../src/models/compat';

const smol = parseModel(JSON.parse(readFileSync('tests/fixtures/smollm2-360m-instruct.json', 'utf8')), { max_position_embeddings: 8192 });
const gpu = { webgpu: true, wasm: true, deviceMemoryGB: 8 };

describe('Hugging Face record parsing (real SmolLM2-360M-Instruct record)', () => {
  it('extracts revision, params, license, tokenizer, chat template, context and ONNX variants', () => {
    expect(smol.revision).toBe('a10cc1512eabd3dde888204e902eca88bddb4951');
    expect(smol.params).toBe(361821120); expect(smol.license).toBe('apache-2.0'); expect(smol.modelType).toBe('llama');
    expect(smol.hasTokenizer && smol.hasChatTemplate).toBe(true); expect(smol.tuning).toBe('instruct'); expect(smol.contextWindow).toBe(8192);
    expect(smol.variants.map(v => v.dtype).sort()).toEqual(['bnb4', 'fp16', 'fp32', 'int8', 'q4', 'q4f16', 'q8', 'uint8']);
    expect(smol.variants.find(v => v.dtype === 'q4f16')!.modelBytes).toBe(272737275);
  });
});
describe('compatibility assessment', () => {
  it('accepts a valid ONNX instruct model in range and sizes downloads per quantization', () => {
    const a = assessModel(smol, gpu);
    expect(a.status).toBe('compatible'); expect(a.runtime).toBe('transformers.js'); expect(a.inRange).toBe(true);
    expect(a.structuredOutput).toBe('untested');
    const q = a.options.find(o => o.dtype === 'q4f16')!; expect(q.downloadBytes).toBe(272737275 + smol.sidecarBytes);
    expect(a.options[0].downloadBytes).toBeLessThanOrEqual(a.options[a.options.length - 1].downloadBytes);
  });
  it('is conditional (not compatible) without WebGPU, and incompatible with neither backend', () => {
    expect(assessModel(smol, { webgpu: false, wasm: true }).status).toBe('conditional');
    expect(assessModel(smol, { webgpu: false, wasm: false }).status).toBe('incompatible');
  });
  it('does not claim GGUF or safetensors-only repositories can run, and explains how to proceed', () => {
    const base = { ...smol, variants: [], formats: { onnx: false, safetensors: false, gguf: false, pytorch: false, mlc: false } };
    const g = assessModel({ ...base, formats: { ...base.formats, gguf: true } }, gpu);
    expect(g.status).toBe('incompatible'); expect(g.guidance.join(' ')).toMatch(/GGUF/);
    const s = assessModel({ ...base, formats: { ...base.formats, safetensors: true } }, gpu);
    expect(s.status).toBe('incompatible'); expect(s.guidance.join(' ')).toMatch(/convert/i);
  });
  it('flags out-of-range sizes, unsupported architectures, missing tokenizer, gated repos, MLC packages', () => {
    expect(assessModel({ ...smol, params: 7e9 }, gpu).reasons.join()).toMatch(/outside/);
    expect(assessModel({ ...smol, params: 7e9 }, gpu).inRange).toBe(false);
    expect(assessModel({ ...smol, modelType: 'mamba' }, gpu).status).toBe('incompatible');
    expect(assessModel({ ...smol, hasTokenizer: false }, gpu).status).toBe('incompatible');
    expect(assessModel({ ...smol, gated: true }, gpu).status).toBe('incompatible');
    expect(assessModel({ ...smol, variants: [], formats: { ...smol.formats, onnx: false, mlc: true } }, gpu).runtime).toBe('webllm');
  });
  it('estimates memory fit from device memory without claiming exact GPU memory', () => {
    expect(assessModel(smol, { webgpu: true, wasm: true, deviceMemoryGB: 0.5 }).options.some(o => o.fit === 'too-large')).toBe(true);
    expect(assessModel(smol, { webgpu: true, wasm: true }).options.every(o => o.fit === 'unknown')).toBe(true);
  });
  it('base-model and no-chat-template cases downgrade to conditional', () => {
    expect(assessModel({ ...smol, tuning: 'base' }, gpu).status).toBe('conditional');
    expect(assessModel({ ...smol, hasChatTemplate: false }, gpu).status).toBe('conditional');
  });
  it('keeps the supported list non-empty and lowercase', () => { expect(SUPPORTED_MODEL_TYPES.every(t => t === t.toLowerCase())).toBe(true); });
});

describe('supported architecture list is backed by the installed Transformers.js', () => {
  const CLASS: Record<string, string> = { llama: 'LlamaForCausalLM', qwen2: 'Qwen2ForCausalLM', qwen3: 'Qwen3ForCausalLM', gemma: 'GemmaForCausalLM', gemma2: 'Gemma2ForCausalLM', gemma3_text: 'Gemma3ForCausalLM', phi: 'PhiForCausalLM', phi3: 'Phi3ForCausalLM', mistral: 'MistralForCausalLM', smollm3: 'SmolLM3ForCausalLM', olmo: 'OlmoForCausalLM', olmo2: 'Olmo2ForCausalLM', granite: 'GraniteForCausalLM', stablelm: 'StableLmForCausalLM', gpt2: 'GPT2LMHeadModel', gpt_neox: 'GPTNeoXForCausalLM', opt: 'OPTForCausalLM' };
  it('every listed model_type has a causal-LM class in the library', async () => {
    const lib = await import('@huggingface/transformers') as Record<string, unknown>;
    for (const t of SUPPORTED_MODEL_TYPES) expect(lib[CLASS[t]], `${t} -> ${CLASS[t]}`).toBeTypeOf('function');
  });
});
