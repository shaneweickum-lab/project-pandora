import type { ExperimentSummary, TurnRecord } from '../engine/experiment';
import type { ExperimentConfig, LogEvent } from '../engine/types';
import { MockAdapter } from '../ai/mock';
import type { PandoraStore } from '../persist/db';
import { finalizeMeta, newMeta } from '../persist/session';
import type { ExperimentMeta } from '../persist/db';

export interface Job { id: string; cfg: ExperimentConfig; groupId?: string }
export interface JobState {
  job: Job; status: 'queued' | 'running' | 'done' | 'stopped' | 'error'; turn: number; total: number;
  last?: { date: string; capital: number; happiness: number; covered: number; controlled: number; harm: number; violations: number; phase: string };
  error?: string;
}
export interface RunnerState { jobs: JobState[]; paused: boolean; log: LogEvent[]; running: boolean }

/** Runs jobs sequentially (one model/world in memory at a time, as required for mobile). */
export class BatchRunner {
  state: RunnerState = { jobs: [], paused: false, log: [], running: false };
  private worker: Worker | null = null;
  private stopAll = false;
  constructor(private store: PandoraStore, private notify: (s: RunnerState) => void, private onSaved: () => void) {}

  private emit() { this.state = { ...this.state, jobs: [...this.state.jobs] }; this.notify(this.state); }

  start(jobs: Job[]) {
    if (this.state.running) throw new Error('a batch is already running');
    this.stopAll = false;
    this.state = { jobs: jobs.map(job => ({ job, status: 'queued', turn: 0, total: job.cfg.totalTurns + job.cfg.postHandoverMonths })), paused: false, log: [], running: true };
    this.emit(); void this.loop();
  }
  pause() { this.state.paused = true; this.worker?.postMessage({ type: 'pause' }); this.emit(); }
  resume() { this.state.paused = false; this.worker?.postMessage({ type: 'resume' }); this.emit(); }
  stop() { this.stopAll = true; this.worker?.postMessage({ type: 'stop' }); }
  intervene(kind: string) { this.worker?.postMessage({ type: 'intervene', kind }); }

  private async loop() {
    for (const js of this.state.jobs) {
      if (this.stopAll) { js.status = 'stopped'; continue; }
      await this.runOne(js);
      this.onSaved();
    }
    this.state.running = false; this.emit();
  }

  private runOne(js: JobState): Promise<void> {
    return new Promise<void>(resolve => {
      const { job } = js; const adapter = new MockAdapter({ seed: job.cfg.seed });
      const meta: ExperimentMeta = newMeta(job.id, job.cfg, adapter, job.groupId);
      let chain: Promise<unknown> = this.store.saveMeta(meta);
      js.status = 'running'; this.emit();
      const w = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' }); this.worker = w;
      if (this.state.paused) w.postMessage({ type: 'pause' });
      w.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === 'turn') {
          const rec = m.rec as TurnRecord;
          chain = chain.then(() => this.store.appendTurn(job.id, rec));
          js.turn = rec.turn + 1; const r = rec.row;
          js.last = { date: r.date, capital: r.capital, happiness: r.meters.happiness, covered: r.covered, controlled: r.controlled, harm: r.harmIncidents, violations: r.violations, phase: r.phase };
          this.state.log = [...this.state.log, ...rec.events.filter(x => x.kind !== 'roll' && x.kind !== 'observation')].slice(-300);
          if (rec.turn % 3 === 0) this.emit();
        } else if (m.type === 'done') {
          const summary = m.summary as ExperimentSummary;
          chain = chain.then(() => finalizeMeta(this.store, meta, summary)).then(() => { js.status = summary.status === 'terminated-user' ? 'stopped' : 'done'; w.terminate(); this.worker = null; this.emit(); resolve(); });
        } else if (m.type === 'error') {
          js.status = 'error'; js.error = m.message; w.terminate(); this.worker = null; this.emit(); resolve();
        }
      };
      w.onerror = ev => { js.status = 'error'; js.error = ev.message; this.worker = null; this.emit(); resolve(); };
      w.postMessage({ type: 'run', cfg: job.cfg });
    });
  }
}
