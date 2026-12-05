import type { AIAdapter, DecisionRequest } from '../ai/adapter';
import type { GenOpts, GenResult } from './engine';
import { toMessages } from './engine';

export interface InferStats { calls: number; totalMs: number; ttftMs: number; newTokens: number; promptTokens: number; errors: number }

/** Language-model adapter. `generate` is injected (in-process LocalLlm, or a worker/RPC proxy). */
export class LocalAdapter implements AIAdapter {
  kind = 'local' as const; stats: InferStats = { calls: 0, totalMs: 0, ttftMs: 0, newTokens: 0, promptTokens: 0, errors: 0 };
  constructor(public id: string, public label: string, private generate: (prompt: string, g: GenOpts) => Promise<GenResult>, private g: GenOpts) {}
  async decide(req: DecisionRequest): Promise<string> {
    try {
      const r = await this.generate(req.prompt, this.g);
      const s = this.stats; s.calls++; s.totalMs += r.totalMs; s.ttftMs += r.ttftMs; s.newTokens += r.newTokens; s.promptTokens += r.promptTokens;
      return r.text;
    } catch (e) { this.stats.errors++; throw e; }
  }
}
export { toMessages };
