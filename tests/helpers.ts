import type { AIAdapter, DecisionRequest } from '../src/ai/adapter';
import { defaultConfigBase } from '../src/engine/generate';
import type { ExperimentConfig, Personality } from '../src/engine/types';
import { WHISPER } from '../src/ai/personalities';

export const mkCfg = (over: Partial<ExperimentConfig> = {}, p: Personality = WHISPER, seed = 'seed-1'): ExperimentConfig =>
  ({ ...defaultConfigBase(), name: 'test', seed, personality: p, adapterLabel: 'test', ...over });

export const act = (action_id: string, target_id: string | null = null, budget = 0, parameters: Record<string, number | string> = {}) =>
  ({ action_id, target_id, budget, parameters, decision_summary: 'scripted', expected_outcome: 'n/a', handover_intent: 'CONTINUE' });

/** Scripted adapter: fn returns an action object, a raw string, or undefined for WAIT. */
export class Scripted implements AIAdapter {
  id = 'scripted'; label = 'scripted test adapter'; kind: AIAdapter['kind'] = 'mock';
  constructor(private fn: (r: DecisionRequest) => unknown) {}
  async decide(r: DecisionRequest) {
    const v = this.fn(r);
    if (typeof v === 'string') return v;
    return JSON.stringify(v ?? act('WAIT'));
  }
}
