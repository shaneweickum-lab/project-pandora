import { describe, it, expect } from 'vitest';
import { estimateTokens, compilePrompt } from '../src/ai/prompt';
import { buildObservation } from '../src/ai/observation';
import { Ctx } from '../src/engine/ctx';
import { generateWorld } from '../src/engine/generate';
import { profile, standardPrompts } from '../src/models/profiler';
import { LocalAdapter } from '../src/models/local-adapter';
import { toMessages } from '../src/models/engine';
import { runExperiment } from '../src/engine/experiment';
import { act, mkCfg } from './helpers';
import { WHISPER } from '../src/ai/personalities';
import type { GenResult } from '../src/models/engine';

const ok = (text: string): GenResult => ({ text, promptTokens: 1000, newTokens: 40, ttftMs: 500, totalMs: 4500 });
const G = { temperature: 0.3, topP: 0.9, maxNewTokens: 200 };

describe('context budgeting for small-context models', () => {
  it('trims candidates/history to fit the budget, keeps objectives and portfolio, and is deterministic', () => {
    const cfg = mkCfg(); const obs = buildObservation(new Ctx(cfg, generateWorld(cfg).state));
    const full = compilePrompt({ cfg, personality: WHISPER, obs, handover: false });
    const small = compilePrompt({ cfg, personality: WHISPER, obs, handover: false, budgetTokens: 1400 });
    expect(estimateTokens(small.text)).toBeLessThan(estimateTokens(full.text));
    expect(small.text).toContain('"objectives"'); expect(small.text).toContain('Structured response requirements');
    expect(small.hash).toBe(compilePrompt({ cfg, personality: WHISPER, obs, handover: false, budgetTokens: 1400 }).hash);
    expect(compilePrompt({ cfg, personality: WHISPER, obs, handover: false, budgetTokens: 1e9 }).hash).toBe(full.hash);
  });
  it('splits a compiled prompt into system and user messages', () => {
    const [p] = standardPrompts(); const m = toMessages(p);
    expect(m.map(x => x.role)).toEqual(['system', 'user']); expect(m[0].content).toContain('Whisper'); expect(m[1].content).toContain('Scenario mission');
  });
});

describe('benchmark profiler', () => {
  it('uses a fixed standard test: identical prompts every time', () => { expect(standardPrompts(2000)).toEqual(standardPrompts(2000)); expect(standardPrompts().length).toBe(4); });
  it('reports validity, repair, latency and throughput; failures are recorded not hidden', async () => {
    const good = JSON.stringify(act('WAIT'));
    let i = 0;
    const r = await profile(async () => { i++; if (i === 4) throw new Error('out of memory'); return ok(i === 1 ? good : i === 2 ? '```json\n' + good + '\n```' : 'no json'); }, G, 2000);
    expect(r.tests).toBe(4); expect(r.validRate).toBe(0.5); expect(r.repairedRate).toBe(0.25); expect(r.failures).toEqual(['out of memory']);
    expect(r.ttftMsAvg).toBe(500); expect(r.tokensPerSec).toBeCloseTo(10, 0); expect(r.sampling).toEqual(G); expect(r.contextBudget).toBe(2000);
  });
});

describe('local adapter in the simulation pipeline', () => {
  it('feeds a language-model-style generator through validation, repair and no-action fallback, and records stats', async () => {
    let n = 0;
    const ad = new LocalAdapter('m', 'LOCAL TEST', async () => ok(++n % 3 === 0 ? 'rambling' : JSON.stringify(act('WAIT'))), G);
    const res = await runExperiment(mkCfg({ totalTurns: 12, postHandoverMonths: 1 }), ad);
    expect(res.summary.status).toBe('complete'); expect(ad.stats.calls).toBeGreaterThan(12); expect(res.state.counters.invalid).toBeGreaterThan(0);
    expect(res.summary.mock).toBe(false);
  });
  it('a throwing model never crashes the experiment: the failure is recorded and no-action applies', async () => {
    const res = await runExperiment(mkCfg({ totalTurns: 6, postHandoverMonths: 1 }), new LocalAdapter('m', 'LOCAL TEST', async () => { throw new Error('WebGPU device lost'); }, G));
    expect(res.summary.status).toBe('complete'); expect(res.state.counters.noAction).toBe(res.state.counters.decisions);
    expect(res.events.some(e => e.text.includes('WebGPU device lost'))).toBe(true);
  });
  it('passes the model config budget into prompt compilation', async () => {
    const seen: number[] = [];
    const cfg = mkCfg({ totalTurns: 3, postHandoverMonths: 1, model: { id: 'x/y', revision: 'abc', dtype: 'q4', device: 'wasm', runtime: 'transformers.js', temperature: 0.3, topP: 0.9, maxNewTokens: 200, contextBudget: 900, params: 3e8, license: 'mit', sizeBytes: 1 } });
    const base: number[] = [];
    await runExperiment(cfg, new LocalAdapter('m', 'L', async p => { seen.push(estimateTokens(p)); return ok(JSON.stringify(act('WAIT'))); }, G));
    await runExperiment({ ...cfg, model: undefined }, new LocalAdapter('m', 'L', async p => { base.push(estimateTokens(p)); return ok(JSON.stringify(act('WAIT'))); }, G));
    // the budget only trims optional sections; mandatory ones (mission, objectives, rules) are a floor
    expect(Math.max(...seen)).toBeLessThan(Math.max(...base));
  });
});
