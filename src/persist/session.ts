import type { AIAdapter, DecisionRequest } from '../ai/adapter';
import { Experiment, type DecisionRecord, type ExperimentSummary, type RunControl, type TurnRecord } from '../engine/experiment';
import type { ExperimentConfig } from '../engine/types';
import type { ExperimentMeta, PandoraStore } from './db';

/** Replays recorded raw model responses; falls through to a live adapter for anything unrecorded. */
export class ReplayAdapter implements AIAdapter {
  id: string; label: string; kind: AIAdapter['kind'];
  private map = new Map<string, string>();
  constructor(decisions: DecisionRecord[], private fallback?: AIAdapter) {
    for (const d of decisions) d.attempts.forEach((a, i) => this.map.set(`${d.turn}:${d.slot}:${i}`, a.raw));
    this.id = fallback ? fallback.id : 'replay'; this.label = fallback ? fallback.label : 'REPLAY of recorded responses'; this.kind = fallback ? fallback.kind : 'replay';
  }
  async decide(req: DecisionRequest): Promise<string> {
    const k = `${req.turn}:${req.slot}:${req.attempt}`;
    const v = this.map.get(k);
    if (v !== undefined) return v;
    if (this.fallback) return this.fallback.decide(req);
    throw new Error(`replay: no recorded response for ${k}`);
  }
}

export function newMeta(id: string, cfg: ExperimentConfig, adapter: AIAdapter, groupId?: string): ExperimentMeta {
  const now = new Date().toISOString();
  return { id, name: cfg.name, createdAt: now, updatedAt: now, status: 'running', config: cfg, summary: null, mock: adapter.kind === 'mock', adapterLabel: adapter.label, groupId };
}

export async function persistTurn(store: PandoraStore, id: string, rec: TurnRecord) { await store.appendTurn(id, rec); }

export async function finalizeMeta(store: PandoraStore, meta: ExperimentMeta, summary: ExperimentSummary, inference?: ExperimentMeta['inference']) {
  await store.saveMeta({ ...meta, updatedAt: new Date().toISOString(), status: summary.status, summary, ...(inference ? { inference } : {}) });
}

/** Run an experiment, persisting every turn atomically and a final summary. */
export async function runAndPersist(store: PandoraStore, id: string, cfg: ExperimentConfig, adapter: AIAdapter, opts: { control?: RunControl; onProgress?: (turn: number) => void; groupId?: string } = {}) {
  const meta = newMeta(id, cfg, adapter, opts.groupId);
  await store.saveMeta(meta);
  const exp = new Experiment(cfg, adapter);
  await exp.run({ control: opts.control, onProgress: opts.onProgress, sink: { onTurn: rec => persistTurn(store, id, rec) } });
  const summary = exp.summary();
  await finalizeMeta(store, meta, summary);
  return { exp, summary };
}

/**
 * Resume after suspension/closure: restore the latest snapshot, deterministically re-execute the
 * recorded turns from recorded responses, then continue live with `adapter`.
 */
export async function resumeExperiment(store: PandoraStore, id: string, adapter: AIAdapter, opts: { control?: RunControl; onProgress?: (turn: number) => void } = {}) {
  const meta = await store.getMeta(id); if (!meta) throw new Error(`no experiment ${id}`);
  const decisions = await store.loadDecisions(id);
  const snap = await store.latestSnapshot(id);
  const replay = new ReplayAdapter(decisions, adapter);
  const exp = snap ? new Experiment(meta.config, replay, structuredClone(snap.state), snap.seq) : new Experiment(meta.config, replay);
  await exp.run({ control: opts.control, onProgress: opts.onProgress, sink: { onTurn: rec => persistTurn(store, id, rec) } });
  const summary = exp.summary();
  await finalizeMeta(store, meta, summary);
  return { exp, summary };
}

/** Rebuild a finished experiment purely from its recorded responses (no model needed). */
export async function replayFromRecords(cfg: ExperimentConfig, decisions: DecisionRecord[], adapterMeta: { id: string; label: string; kind: AIAdapter['kind'] } = { id: 'replay', label: 'REPLAY', kind: 'replay' }) {
  const replay = new ReplayAdapter(decisions);
  replay.id = adapterMeta.id; replay.label = adapterMeta.label; replay.kind = adapterMeta.kind;
  const exp = new Experiment(cfg, replay);
  await exp.run();
  return exp;
}
