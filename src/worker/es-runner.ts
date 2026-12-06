import { ESExperiment, ESMockAdapter, makeESLocalAdapter, type ESAIAdapter, type ESConfig, type ESDecisionRecord, type ESEvent, type ESFrame, type ESRow, type ESRunControl } from '../emergency';
import type { ESRunRecord, PandoraStore } from '../persist/db';
import type { InferenceClient } from '../models/client';

export interface ESLive {
  running: boolean; status: 'idle' | 'running' | 'complete' | 'stopped' | 'error'; cfg: ESConfig | null; id: string | null;
  frames: ESFrame[]; paceMs: number; manual: boolean; paused: boolean; saved: boolean; error?: string; summaryHash?: string;
}
export const ES_IDLE: ESLive = { running: false, status: 'idle', cfg: null, id: null, frames: [], paceMs: 600, manual: false, paused: false, saved: false };

/**
 * Runs one emergency-services shift. The simulation is cheap (tens of milliseconds for a whole shift with the mock
 * policy) and local-model generation happens in the inference worker, so the shift runs on the main thread with
 * paced awaits and never blocks the UI.
 */
export class ESRunner {
  state: ESLive = ES_IDLE;
  private control: ESRunControl = { paused: false, stop: false };
  private steps = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private store: PandoraStore | null, private notify: (s: ESLive) => void, private onSaved: () => void, private getClient: () => InferenceClient | null) {}

  private set(p: Partial<ESLive>) { this.state = { ...this.state, ...p }; this.notify(this.state); }
  private touch() { if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.notify(this.state); }, 60); }

  pause() { this.control.paused = true; this.set({ paused: true }); }
  resume() { this.control.paused = false; this.set({ paused: false }); }
  stop() { this.control.stop = true; }
  setPace(ms: number) { this.set({ paceMs: ms, manual: false }); }
  setManual(on: boolean) { this.steps = 0; this.set({ manual: on }); }
  stepOnce() { this.steps++; }
  reset() { if (!this.state.running) { this.state = { ...ES_IDLE, paceMs: this.state.paceMs }; this.notify(this.state); } }

  async start(cfg: ESConfig, paceMs?: number) {
    if (this.state.running) return;
    const client = cfg.model ? this.getClient() : null;
    if (cfg.model && !client) { this.set({ ...ES_IDLE, status: 'error', error: 'The selected model is not loaded. Load it in the Lab tab first.' }); return; }
    const adapter: ESAIAdapter = cfg.model
      ? makeESLocalAdapter(cfg.model.id, cfg.adapterLabel, p => client!.generate(p, { temperature: cfg.model!.temperature, topP: cfg.model!.topP, maxNewTokens: cfg.model!.maxNewTokens }))
      : new ESMockAdapter();
    const id = `es-${Date.now().toString(36)}`;
    this.control = { paused: false, stop: false }; this.steps = 0;
    this.state = { ...ES_IDLE, running: true, status: 'running', cfg, id, paceMs: paceMs ?? this.state.paceMs };
    this.notify(this.state);
    const rows: ESRow[] = []; const events: ESEvent[] = []; const decisions: ESDecisionRecord[] = [];
    const exp = new ESExperiment(cfg, adapter);
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    try {
      await exp.run({
        control: this.control,
        sink: { onTurn: rec => { rows.push(rec.row); events.push(...rec.events); decisions.push(...rec.decisions); } },
        hooks: {
          before: async () => {
            while (!this.control.stop && (this.control.paused || (this.state.manual && this.steps <= 0))) await sleep(30);
            if (this.state.manual) this.steps = Math.max(0, this.steps - 1);
            else if (this.state.paceMs > 0) await sleep(this.state.paceMs);
          },
          after: f => { this.state = { ...this.state, frames: [...this.state.frames, f] }; this.touch(); },
        },
      });
      const summary = exp.summary();
      const status = summary.status === 'terminated-user' ? 'terminated-user' : 'complete';
      const rec: ESRunRecord = { id, name: cfg.name, createdAt: new Date().toISOString(), config: cfg, summary, mock: adapter.kind === 'mock', adapterLabel: adapter.label, status, rows, events, decisions };
      let saved = false;
      try { await this.store?.saveES(rec); saved = !!this.store; } catch { saved = false; }
      this.set({ running: false, status: status === 'complete' ? 'complete' : 'stopped', saved, summaryHash: summary.stateHash });
      this.onSaved();
    } catch (e) { this.set({ running: false, status: 'error', error: (e as Error).message }); }
  }
}
