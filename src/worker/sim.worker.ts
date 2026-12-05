/// <reference lib="webworker" />
import { Experiment, type RunControl } from '../engine/experiment';
import { MockAdapter } from '../ai/mock';
import { LocalAdapter } from '../models/local-adapter';
import type { GenResult } from '../models/engine';
import type { ExperimentConfig } from '../engine/types';

// The simulation runs off the main thread so the mobile UI never blocks.
const control: RunControl = { paused: false, stop: false };
let exp: Experiment | null = null;
// live pacing: how long to hold between decision windows, or wait for the observer to step manually
const pace = { ms: 0, manual: false, steps: 0 };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const rpc = new Map<number, { res: (r: GenResult) => void; rej: (e: Error) => void }>(); let rid = 1;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'pause') control.paused = true;
  else if (m.type === 'resume') control.paused = false;
  else if (m.type === 'stop') control.stop = true;
  else if (m.type === 'pace') pace.ms = Math.max(0, Number(m.ms) || 0);
  else if (m.type === 'manual') { pace.manual = !!m.on; if (!m.on) pace.steps = 0; }
  else if (m.type === 'step') pace.steps++;
  else if (m.type === 'inferResult') { const p = rpc.get(m.rid); rpc.delete(m.rid); if (m.error) p?.rej(new Error(m.error)); else p?.res(m.r); }
  else if (m.type === 'intervene') { try { exp?.queueIntervention(m.kind); } catch (err) { (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error).message }); } }
  else if (m.type === 'run') {
    const cfg = m.cfg as ExperimentConfig;
    const mc = cfg.model;
    // Local model: generation is delegated to the main thread's inference worker over RPC.
    const adapter = mc
      ? new LocalAdapter(mc.id, `LOCAL MODEL ${mc.id}@${mc.revision.slice(0, 8)} (${mc.dtype}, ${mc.device})`,
          (prompt, g) => new Promise<GenResult>((res, rej) => { const id = rid++; rpc.set(id, { res, rej }); (self as unknown as Worker).postMessage({ type: 'infer', rid: id, prompt, g }); }),
          { temperature: mc.temperature, topP: mc.topP, maxNewTokens: mc.maxNewTokens })
      : new MockAdapter({ seed: cfg.seed, corruptRate: m.corruptRate ?? 0 });
    exp = new Experiment(cfg, adapter);
    try {
      const live = !!m.live;
      await exp.run({
        control,
        hooks: live ? {
          before: async () => {
            while (!control.stop && (control.paused || (pace.manual && pace.steps <= 0))) await sleep(30);
            if (pace.manual) pace.steps = Math.max(0, pace.steps - 1);
            else if (pace.ms > 0) await sleep(pace.ms);
          },
          after: f => (self as unknown as Worker).postMessage({ type: 'window', f: { ...f, observation: f.observation ? { ...f.observation, candidates: f.observation.candidates.slice(0, 6) } : null } }),
        } : undefined,
        sink: { onTurn: async rec => { (self as unknown as Worker).postMessage({ type: 'turn', rec }); await new Promise(r => setTimeout(r, 0)); } },
      });
      (self as unknown as Worker).postMessage({ type: 'done', summary: exp.summary(), inference: adapter instanceof LocalAdapter ? adapter.stats : null });
    } catch (err) { (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error).message }); }
  }
};
