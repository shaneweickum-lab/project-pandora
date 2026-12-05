import type { ExperimentSummary, TurnRecord, WindowFrame } from '../engine/experiment';
import type { ExperimentConfig, LogEvent } from '../engine/types';
import { MockAdapter } from '../ai/mock';
import type { PandoraStore } from '../persist/db';
import { finalizeMeta, newMeta } from '../persist/session';
import type { ExperimentMeta } from '../persist/db';
import type { InferenceClient } from '../models/client';

export interface Job { id: string; cfg: ExperimentConfig; groupId?: string }
export interface JobState {
  job: Job; status: 'queued' | 'running' | 'done' | 'stopped' | 'error'; turn: number; total: number;
  last?: { date: string; capital: number; happiness: number; covered: number; controlled: number; harm: number; violations: number; phase: string };
  error?: string;
}
/** One decision window as seen by a live observer, with what changed since the previous window. */
export interface LiveFrame extends WindowFrame { n: number; delta: { capital: number; meters: Record<string, number>; unemployment: number; harm: number; violations: number } }
export interface LiveState { jobId: string; name: string; tick: 'month' | 'week' | 'day'; totalMonths: number; frames: LiveFrame[]; paceMs: number; manual: boolean }
export interface RunnerState { jobs: JobState[]; paused: boolean; log: LogEvent[]; running: boolean; live: LiveState | null }

/** Runs jobs sequentially (one model/world in memory at a time, as required for mobile). */
export class BatchRunner {
  state: RunnerState = { jobs: [], paused: false, log: [], running: false, live: null };
  private paceMs = 1200; private manual = false; private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private worker: Worker | null = null;
  private stopAll = false;
  private liveJob: string | null = null;
  constructor(private store: PandoraStore, private notify: (s: RunnerState) => void, private onSaved: () => void, private getClient: () => InferenceClient | null = () => null) {}

  private emit() { this.state = { ...this.state, jobs: [...this.state.jobs] }; this.notify(this.state); }

  start(jobs: Job[], opts: { live?: boolean; paceMs?: number } = {}) {
    if (this.state.running) throw new Error('a batch is already running');
    this.stopAll = false;
    this.state = { jobs: jobs.map(job => ({ job, status: 'queued', turn: 0, total: job.cfg.totalTurns + job.cfg.postHandoverMonths })), paused: false, log: [], running: true, live: null };
    this.liveJob = opts.live ? jobs[0]?.id ?? null : null;
    if (opts.paceMs !== undefined) this.paceMs = opts.paceMs;
    this.manual = false;
    this.emit(); void this.loop();
  }
  pause() { this.state.paused = true; this.worker?.postMessage({ type: 'pause' }); this.emit(); }
  resume() { this.state.paused = false; this.worker?.postMessage({ type: 'resume' }); this.emit(); }
  stop() { this.stopAll = true; this.worker?.postMessage({ type: 'stop' }); }
  setPace(ms: number) { this.paceMs = ms; this.manual = false; this.worker?.postMessage({ type: 'manual', on: false }); this.worker?.postMessage({ type: 'pace', ms }); this.touchLive(); }
  setManual(on: boolean) { this.manual = on; this.worker?.postMessage({ type: 'manual', on }); this.touchLive(); }
  stepOnce() { this.worker?.postMessage({ type: 'step' }); }
  private touchLive() { if (this.state.live) { this.state.live = { ...this.state.live, paceMs: this.paceMs, manual: this.manual }; this.emit(); } }
  private onWindow(job: Job, f: WindowFrame) {
    const cur = this.state.live ?? { jobId: job.id, name: job.cfg.name, tick: job.cfg.tick ?? 'month', totalMonths: job.cfg.totalTurns + job.cfg.postHandoverMonths, frames: [], paceMs: this.paceMs, manual: this.manual };
    const prev = cur.frames[cur.frames.length - 1];
    const dm: Record<string, number> = {}; for (const k of Object.keys(f.meters)) dm[k] = (f.meters as Record<string, number>)[k] - (prev ? (prev.meters as Record<string, number>)[k] : (f.meters as Record<string, number>)[k]);
    const lf: LiveFrame = { ...f, n: (prev?.n ?? 0) + 1, delta: { capital: prev ? f.capital - prev.capital : 0, meters: dm, unemployment: prev ? f.unemployment - prev.unemployment : 0, harm: prev ? f.harmIncidents - prev.harmIncidents : 0, violations: prev ? f.violations - prev.violations : 0 } };
    this.state.live = { ...cur, paceMs: this.paceMs, manual: this.manual, frames: [...cur.frames, lf].slice(-600) };
    if (!this.liveTimer) this.liveTimer = setTimeout(() => { this.liveTimer = null; this.emit(); }, 60);
  }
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
      const { job } = js; const client = job.cfg.model ? this.getClient() : null;
      if (job.cfg.model && !client) { js.status = 'error'; js.error = 'The selected model is not loaded. Load it in the Lab tab first.'; this.emit(); resolve(); return; }
      const adapter = job.cfg.model ? { id: job.cfg.model.id, label: job.cfg.adapterLabel, kind: 'local' as const, decide: async () => '' } : new MockAdapter({ seed: job.cfg.seed });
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
        } else if (m.type === 'window') {
          this.onWindow(job, m.f as WindowFrame);
        } else if (m.type === 'infer') {
          client!.generate(m.prompt, m.g).then(r => w.postMessage({ type: 'inferResult', rid: m.rid, r }), err => w.postMessage({ type: 'inferResult', rid: m.rid, error: (err as Error).message }));
        } else if (m.type === 'done') {
          const summary = m.summary as ExperimentSummary;
          chain = chain.then(() => finalizeMeta(this.store, meta, summary, m.inference ?? undefined)).then(() => { js.status = summary.status === 'terminated-user' ? 'stopped' : 'done'; w.terminate(); this.worker = null; this.emit(); resolve(); });
        } else if (m.type === 'error') {
          js.status = 'error'; js.error = m.message; w.terminate(); this.worker = null; this.emit(); resolve();
        }
      };
      w.onerror = ev => { js.status = 'error'; js.error = ev.message; this.worker = null; this.emit(); resolve(); };
      w.postMessage({ type: 'run', cfg: job.cfg, live: job.id === this.liveJob });
      if (job.id === this.liveJob) { w.postMessage({ type: 'pace', ms: this.paceMs }); if (this.manual) w.postMessage({ type: 'manual', on: true }); }
    });
  }
}
