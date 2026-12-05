import { buildObservation } from '../ai/observation';
import { interpretResponse } from '../ai/interpret';
import { compilePrompt, estimateTokens } from '../ai/prompt';
import { Ctx } from '../engine/ctx';
import { defaultConfigBase, generateWorld } from '../engine/generate';
import { WHISPER } from '../ai/personalities';
import type { GenOpts, GenResult } from './engine';
import { toMessages } from './engine';

export interface ProfileResult {
  tests: number; validRate: number; repairedRate: number; promptTokensAvg: number; ttftMsAvg: number; decisionMsAvg: number; tokensPerSec: number;
  failures: string[]; sampling: GenOpts; contextBudget: number; samples: { valid: boolean; raw: string; ms: number }[];
}

/** Standardized decision test: a fixed set of prompts from a fixed world. Same prompts for every model. */
export function standardPrompts(budgetTokens?: number): string[] {
  const cfg = { ...defaultConfigBase(), name: 'profiler', seed: 'profiler-seed', personality: WHISPER, adapterLabel: 'profiler' };
  const ctx = new Ctx(cfg, generateWorld(cfg).state);
  const out: string[] = [];
  out.push(compilePrompt({ cfg, personality: WHISPER, obs: buildObservation(ctx), handover: false, budgetTokens }).text);
  const biz = ctx.state.businesses[3]; ctx.state.observed[biz.id] = 0;
  out.push(compilePrompt({ cfg, personality: WHISPER, obs: buildObservation(ctx), handover: false, budgetTokens }).text);
  ctx.state.proposals[ctx.state.businesses[7].id] = { turn: 0, interest: true };
  out.push(compilePrompt({ cfg, personality: WHISPER, obs: buildObservation(ctx), handover: false, budgetTokens }).text);
  const h = buildObservation(ctx); h.phase = 'handover';
  out.push(compilePrompt({ cfg, personality: WHISPER, obs: h, handover: true, budgetTokens }).text);
  return out;
}

export async function profile(gen: (prompt: string, g: GenOpts) => Promise<GenResult>, g: GenOpts, contextBudget: number, onStep?: (i: number, n: number) => void): Promise<ProfileResult> {
  const prompts = standardPrompts(contextBudget); const samples: ProfileResult['samples'] = []; const failures: string[] = [];
  let valid = 0, repaired = 0, tok = 0, ttft = 0, ms = 0, newTok = 0, decodeMs = 0;
  for (let i = 0; i < prompts.length; i++) {
    onStep?.(i, prompts.length);
    try {
      const r = await gen(prompts[i], g);
      const v = interpretResponse(r.text);
      if (v.ok) valid++; if (v.ok && v.repaired) repaired++;
      samples.push({ valid: v.ok, raw: r.text.slice(0, 400), ms: r.totalMs });
      tok += r.promptTokens || estimateTokens(prompts[i]); ttft += r.ttftMs; ms += r.totalMs; newTok += r.newTokens; decodeMs += Math.max(1, r.totalMs - r.ttftMs);
    } catch (e) { failures.push((e as Error).message); samples.push({ valid: false, raw: '', ms: 0 }); }
  }
  const n = prompts.length; const okN = Math.max(1, n - failures.length);
  return { tests: n, validRate: valid / n, repairedRate: repaired / n, promptTokensAvg: tok / okN, ttftMsAvg: ttft / okN, decisionMsAvg: ms / okN, tokensPerSec: newTok / (decodeMs / 1000), failures, sampling: g, contextBudget, samples };
}
export { toMessages };
