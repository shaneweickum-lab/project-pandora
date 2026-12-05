import type { Dtype } from './types';

export interface LoadOpts { id: string; revision: string; dtype: Dtype; device: 'webgpu' | 'wasm' | 'cpu'; onProgress?: (p: { file: string; loaded: number; total: number; status: string }) => void }
export interface GenOpts { temperature: number; topP: number; maxNewTokens: number }
export interface GenResult { text: string; promptTokens: number; newTokens: number; ttftMs: number; totalMs: number }
export type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

/**
 * Thin wrapper over Transformers.js text generation. Loaded lazily so the simulation core never
 * depends on it. NOTE: Transformers.js exposes no sampling seed, so model output is not seedable.
 */
export class LocalLlm {
  private constructor(private pipe: any, private lib: any, readonly opts: LoadOpts, readonly loadMs: number) {}

  static async load(opts: LoadOpts): Promise<LocalLlm> {
    const t0 = performance.now();
    const lib: any = await import('@huggingface/transformers');
    if (opts.revision) lib.env.allowLocalModels = false;
    const pipe = await lib.pipeline('text-generation', opts.id, {
      dtype: opts.dtype, device: opts.device, revision: opts.revision || 'main',
      progress_callback: (p: any) => opts.onProgress?.({ file: p.file ?? '', loaded: p.loaded ?? 0, total: p.total ?? 0, status: p.status ?? '' }),
    });
    return new LocalLlm(pipe, lib, opts, performance.now() - t0);
  }

  async generate(messages: Msg[], g: GenOpts): Promise<GenResult> {
    const t0 = performance.now(); let first = 0; let n = 0;
    const tok = this.pipe.tokenizer;
    const promptText = tok.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false }) as string;
    const promptTokens = (tok.encode(promptText) as number[]).length;
    const streamer = new this.lib.TextStreamer(tok, { skip_prompt: true, skip_special_tokens: true, callback_function: () => { if (!first) first = performance.now(); n++; } });
    const out = await this.pipe(messages, { max_new_tokens: g.maxNewTokens, temperature: Math.max(g.temperature, 0.01), top_p: g.topP, do_sample: g.temperature > 0, streamer, return_full_text: false });
    const end = performance.now();
    const gen = out[0].generated_text; const text = typeof gen === 'string' ? gen : gen.at(-1)?.content ?? '';
    return { text, promptTokens, newTokens: n, ttftMs: first ? first - t0 : end - t0, totalMs: end - t0 };
  }

  async dispose() { try { await this.pipe.dispose?.(); } catch { /* ignore */ } }
}

/** Split a compiled prompt into system (context + personality) and user (everything else). */
export function toMessages(prompt: string): Msg[] {
  const i = prompt.indexOf('## Scenario mission');
  if (i < 0) return [{ role: 'user', content: prompt }];
  return [{ role: 'system', content: prompt.slice(0, i).trim() }, { role: 'user', content: prompt.slice(i).trim() }];
}
