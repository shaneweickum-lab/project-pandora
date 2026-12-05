// Manual live check (not part of `npm test`): real download + generation in Node.
import { it } from 'vitest';
import { LocalLlm, toMessages } from '../../src/models/engine';
import { compilePrompt } from '../../src/ai/prompt';
import { buildObservation } from '../../src/ai/observation';
import { Ctx } from '../../src/engine/ctx';
import { generateWorld } from '../../src/engine/generate';
import { mkCfg } from '../helpers';
import { interpretResponse } from '../../src/ai/interpret';

it('live generation', async () => {
const id = process.env.MODEL ?? 'HuggingFaceTB/SmolLM2-135M-Instruct';
const llm = await LocalLlm.load({ id, revision: '', dtype: (process.env.DTYPE as any) ?? 'q4', device: 'cpu', onProgress: p => { if (p.status === 'done') console.log('downloaded', p.file); } });
console.log('load ms', Math.round(llm.loadMs));
const cfg = mkCfg(); const obs = buildObservation(new Ctx(cfg, generateWorld(cfg).state));
const prompt = compilePrompt({ cfg, personality: cfg.personality, obs, handover: false });
const r = await llm.generate(toMessages(prompt.text), { temperature: 0.2, topP: 0.9, maxNewTokens: 160 });
console.log(JSON.stringify({ promptTokens: r.promptTokens, newTokens: r.newTokens, ttftMs: Math.round(r.ttftMs), totalMs: Math.round(r.totalMs), tps: +(r.newTokens / ((r.totalMs - r.ttftMs) / 1000)).toFixed(1) }));
console.log('RAW:', r.text);
console.log('INTERPRET:', JSON.stringify(interpretResponse(r.text)).slice(0, 300));

});
