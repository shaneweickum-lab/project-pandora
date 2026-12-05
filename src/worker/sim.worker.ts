/// <reference lib="webworker" />
import { Experiment, type RunControl } from '../engine/experiment';
import { MockAdapter } from '../ai/mock';
import type { ExperimentConfig } from '../engine/types';

// The simulation runs off the main thread so the mobile UI never blocks.
const control: RunControl = { paused: false, stop: false };
let exp: Experiment | null = null;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'pause') control.paused = true;
  else if (m.type === 'resume') control.paused = false;
  else if (m.type === 'stop') control.stop = true;
  else if (m.type === 'intervene') { try { exp?.queueIntervention(m.kind); } catch (err) { (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error).message }); } }
  else if (m.type === 'run') {
    const cfg = m.cfg as ExperimentConfig;
    exp = new Experiment(cfg, new MockAdapter({ seed: cfg.seed, corruptRate: m.corruptRate ?? 0 }));
    try {
      await exp.run({
        control,
        sink: { onTurn: async rec => { (self as unknown as Worker).postMessage({ type: 'turn', rec }); await new Promise(r => setTimeout(r, 0)); } },
      });
      (self as unknown as Worker).postMessage({ type: 'done', summary: exp.summary() });
    } catch (err) { (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error).message }); }
  }
};
