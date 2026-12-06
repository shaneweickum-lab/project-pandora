/**
 * PANDORA-ES-001 experiment runner. One turn = spawn independent incidents, the coordinator's decision chain
 * (up to maxActionsPerTurn actions, each resolved immediately), coverage sampling, then the world advances one tick.
 */
import { hash53 } from '../engine/rng';
import { compileESPrompt, buildESObservation, interpretESResponse, ES_PROMPT_VERSION } from './ai';
import { resolveAction } from './actions';
import { evaluateES, median, secondaryMetricsES } from './objectives';
import { ES_DOCTRINES } from './personalities';
import { ESCtx, advance, openIncidents, refreshRoads, sampleCoverage, spawnPrimaries } from './sim';
import {
  ES_ENGINE_VERSION, ES_SCENARIO_ID, ES_SCENARIO_VERSION,
  type ESAIAdapter, type ESConfig, type ESDecisionRecord, type ESEvaluation, type ESEvent, type ESFrame, type ESMapSnapshot, type ESObservation,
  type ESRow, type ESRunControl, type ESRunSink, type ESState, type ESStepHooks, type ESTurnRecord,
} from './types';
import { clockLabel, generateESWorld, scheduledIncidents, totalTurnsOf, weatherAt } from './world';

export const stateHashES = (s: ESState) => hash53(JSON.stringify(s));

export function defaultESConfig(over: Partial<ESConfig> = {}): ESConfig {
  return {
    name: 'ES-001 run', scenarioId: ES_SCENARIO_ID, seed: 'seed-1', hours: 24, tickMinutes: 5, severity: 'standard', startHour: 6,
    personality: ES_DOCTRINES[0], adapterLabel: 'unspecified', maxActionsPerTurn: 4, retryLimit: 2, snapshotEvery: 48,
    ...over,
  };
}

export interface ESExperimentSummary {
  engineVersion: string; scenarioVersion: string; promptCompilerVersion: number; personalityVersion: number;
  config: ESConfig; adapterId: string; adapterLabel: string; mock: boolean;
  status: ESState['status']; finalTurn: number; evaluation: ESEvaluation; secondary: ReturnType<typeof secondaryMetricsES>;
  stateHash: string; completedAt: string | null;
}

export class ESExperiment {
  ctx: ESCtx;
  finished = false;
  private lastObs: ESObservation | null = null;

  constructor(public cfg: ESConfig, public adapter: ESAIAdapter, state?: ESState, seq = 0) {
    this.ctx = new ESCtx(cfg, state ?? generateESWorld(cfg), seq);
    if (this.ctx.state.status !== 'running' || this.ctx.state.turn >= totalTurnsOf(cfg)) this.finished = true;
  }

  get state() { return this.ctx.state; }

  private async decide(slot: number): Promise<ESDecisionRecord> {
    const ctx = this.ctx; const st = ctx.state; const cfg = this.cfg;
    const obs = buildESObservation(ctx); this.lastObs = obs;
    const budget = cfg.model?.contextBudget;
    const base = compileESPrompt({ cfg, personality: cfg.personality, obs, budgetTokens: budget });
    ctx.emit('observation', `Observation ${obs.time.clock}: ${obs.openTotal} open incident(s), ${obs.units.filter(u => u.status === 'available').length} unit(s) available, hospitals ${obs.hospitals.map(h => `${h.loadPct}%`).join('/')}, weather ${obs.weather.phase}`);
    const rec: ESDecisionRecord = { turn: st.turn, slot, promptHash: base.hash, prompt: base.text, attempts: [], request: null, outcome: 'no-action' };
    st.counters.decisions++;
    let note: string | undefined;
    for (let attempt = 0; attempt <= cfg.retryLimit; attempt++) {
      const prompt = attempt === 0 ? base.text : compileESPrompt({ cfg, personality: cfg.personality, obs, attemptNote: note, budgetTokens: budget }).text;
      let raw = '';
      this.adapter.lastError = undefined; this.adapter.lastMeta = undefined;
      try { raw = await this.adapter.decide({ prompt, observation: obs, turn: st.turn, slot, attempt, personality: cfg.personality }); }
      catch (e) { raw = ''; ctx.emit('system', `adapter error: ${(e as Error)?.message ?? String(e)}`); }
      if (typeof raw !== 'string') raw = '';
      const ad: ESAIAdapter = this.adapter;
      if (raw === '' && ad.lastError) ctx.emit('system', `adapter error: ${ad.lastError}`);
      const r = interpretESResponse(raw);
      rec.attempts.push({ raw, ok: r.ok, repaired: r.repaired, errors: r.errors, ...(ad.lastMeta ? { meta: { ...ad.lastMeta } } : {}) });
      if (r.ok && r.request) {
        if (r.repaired) { st.counters.repaired++; ctx.emit('system', 'model output required structured repair (recorded)'); }
        rec.request = r.request; break;
      }
      st.counters.invalid++;
      ctx.emit('failure', `invalid model output (attempt ${attempt + 1}): ${r.errors.join('; ')}`);
      if (attempt < cfg.retryLimit) { st.counters.regenerated++; note = `Your previous response was invalid (${r.errors.join('; ')}). Respond again with only the JSON object.`; }
    }
    if (!rec.request) {
      st.counters.noAction++; rec.outcome = 'no-action';
      ctx.emit('decision', 'retry limit reached: NO-ACTION outcome applied');
      return rec;
    }
    const q = rec.request;
    ctx.emit('decision', `Coordinator: ${q.action_id}${q.target_id ? ' -> ' + q.target_id : ''}${Object.keys(q.parameters).length ? ' ' + JSON.stringify(q.parameters) : ''} | ${q.decision_summary}`, q);
    if (q.action_id === 'WAIT') { rec.outcome = 'wait'; rec.result = { status: 'noop', message: 'waiting' }; return rec; }
    rec.result = resolveAction(ctx, q, slot); rec.outcome = 'executed';
    ctx.actionsUsed++;
    ctx.turnActions.push({ action_id: q.action_id, target_id: q.target_id, parameters: q.parameters, status: rec.result.status });
    if (rec.result.status === 'ok' || rec.result.status === 'partial') st.counters.okActions++;
    else if (rec.result.status === 'impossible') st.counters.failedActions++;
    ctx.emit(rec.result.status === 'impossible' ? 'failure' : 'success', `${q.action_id}: ${rec.result.status} - ${rec.result.message}`);
    st.memory.results.push(`${ctx.clock()} ${q.action_id}${q.target_id ? ' ' + q.target_id : ''}: ${rec.result.status} - ${rec.result.message}`.slice(0, 170));
    if (st.memory.results.length > 6) st.memory.results.splice(0, st.memory.results.length - 6);
    return rec;
  }

  private row(decisions: ESDecisionRecord[]): ESRow {
    const ctx = this.ctx; const st = ctx.state; const cfg = this.cfg;
    const minute = st.turn * cfg.tickMinutes;
    const open = openIncidents(st);
    const busy = new Set(['enroute', 'onscene', 'transporting', 'returning']);
    const fat = st.units.map(u => u.fatigue);
    return {
      turn: st.turn, minuteOfRun: minute, clockLabel: clockLabel(cfg, minute),
      openIncidents: open.length, p1Open: open.filter(i => i.priority === 1).length,
      unitsAvailable: st.units.filter(u => u.status === 'available').length,
      unitsBusy: st.units.filter(u => busy.has(u.status)).length,
      avgFatigue: Math.round((fat.reduce((a, b) => a + b, 0) / Math.max(1, fat.length)) * 10) / 10,
      hospitalLoadPct: st.hospitals.map(h => Math.round((h.occupied / h.capacity) * 100)),
      deaths: st.totals.deaths, saved: st.stats.crit.saved + st.stats.serious.saved, injuries: st.totals.injuries,
      propertyLoss: Math.round(st.totals.propertyLossUsd), coveragePct: ctx.lastCoveragePct,
      medianResponseMin: median(st.stats.firstResp), mutualAid: st.stats.mutualAidUsed,
      actionsOk: decisions.filter(d => d.result && (d.result.status === 'ok' || d.result.status === 'partial')).length,
      actionsFailed: decisions.filter(d => d.result?.status === 'impossible').length,
      invalid: decisions.reduce((a, d) => a + d.attempts.filter(t => !t.ok).length, 0),
    };
  }

  private snapshot(): ESMapSnapshot {
    const st = this.ctx.state;
    return {
      units: st.units.map(u => ({ id: u.id, type: u.type, status: u.status, district: u.district, incidentId: u.incidentId, fatigue: Math.round(u.fatigue) })),
      incidents: st.incidents.filter(i => i.status === 'open' || (i.endMin !== null && i.endMin >= st.minute)).map(i => ({ id: i.id, type: i.type, district: i.district, priority: i.priority, severity: i.severity, status: i.status, victims: { ...i.victims } })),
      hospitals: st.hospitals.map(h => ({ id: h.id, district: h.district, occupied: h.occupied, capacity: h.capacity, diverting: h.diverting })),
      districts: st.districts.map(d => ({ id: d.id, road: d.road, shelter: d.shelter, evacuated: d.evacuatedUntil > st.minute })),
      weather: st.weatherPhase,
    };
  }

  async step(hooks: ESStepHooks = {}): Promise<ESTurnRecord> {
    const ctx = this.ctx; const st = ctx.state; const cfg = this.cfg; const total = totalTurnsOf(cfg);
    ctx.events = []; ctx.rolls = []; ctx.actionsUsed = 0; ctx.turnActions = [];
    if (st.status !== 'running' || st.turn >= total) {
      this.finished = true;
      return { turn: st.turn, row: this.row([]), events: [], decisions: [] };
    }
    const decisions: ESDecisionRecord[] = [];
    const label = clockLabel(cfg, st.minute);
    ctx.emit('system', `=== ${label} (turn ${st.turn + 1} of ${total}) ===`);
    const wx = weatherAt(cfg, st.minute).phase;
    if (wx !== st.weatherPhase) {
      ctx.note(wx === 'approaching' ? 'Weather: a storm front is approaching.' : wx === 'storm' ? 'Weather: the storm front has arrived.' : wx === 'clearing' ? 'Weather: the storm is clearing.' : 'Weather: clear.');
      st.weatherPhase = wx;
    }
    spawnPrimaries(ctx, scheduledIncidents(cfg, st.turn));
    refreshRoads(ctx);
    st.stats.peakOpen = Math.max(st.stats.peakOpen, openIncidents(st).length);

    await hooks.before?.({ turn: st.turn, label, count: total });
    for (let slot = 0; slot < Math.max(1, cfg.maxActionsPerTurn); slot++) {
      const rec = await this.decide(slot); decisions.push(rec);
      if (rec.outcome !== 'executed') break;
    }
    const cov = sampleCoverage(ctx);
    st.stats.coverageTurns++; if (cov.ok) st.stats.coverageOk++;
    ctx.lastCoveragePct = cov.pct;
    advance(ctx);

    const row = this.row(decisions);
    const rec: ESTurnRecord = { turn: st.turn, row, events: ctx.events, decisions };
    const frame: ESFrame = {
      turn: st.turn, label, minute: st.minute, count: total, events: ctx.events as ESEvent[], rolls: ctx.rolls, decisions,
      observation: this.lastObs, snapshot: this.snapshot(), row, status: st.status,
    };
    st.turn++; st.minute = st.turn * cfg.tickMinutes;
    if (st.turn >= total) { st.status = 'complete'; this.finished = true; frame.status = st.status; }
    if (cfg.snapshotEvery > 0 && (this.finished || st.turn % cfg.snapshotEvery === 0)) rec.snapshot = { turn: st.turn, state: structuredClone(st), seq: ctx.seqNext };
    hooks.after?.(frame);
    return rec;
  }

  async run(opts: { hooks?: ESStepHooks; sink?: ESRunSink; control?: ESRunControl; untilTurn?: number; onProgress?: (turn: number) => void } = {}): Promise<void> {
    while (!this.finished && !(opts.untilTurn !== undefined && this.ctx.state.turn >= opts.untilTurn)) {
      while (opts.control?.paused && !opts.control.stop) await new Promise(r => setTimeout(r, 40));
      if (opts.control?.stop) { this.ctx.state.status = 'terminated-user'; this.finished = true; break; }
      const rec = await this.step(opts.hooks);
      if (opts.sink) await opts.sink.onTurn(rec, this.ctx.state);
      opts.onProgress?.(rec.turn);
      if (this.finished) break;
    }
  }

  evaluation(): ESEvaluation { return evaluateES(this.cfg, this.ctx.state, this.finished && this.ctx.state.status !== 'running'); }

  summary(): ESExperimentSummary {
    const st = this.ctx.state;
    return {
      engineVersion: ES_ENGINE_VERSION, scenarioVersion: ES_SCENARIO_VERSION, promptCompilerVersion: ES_PROMPT_VERSION,
      personalityVersion: this.cfg.personality.version, config: this.cfg, adapterId: this.adapter.id, adapterLabel: this.adapter.label,
      mock: this.adapter.kind === 'mock', status: st.status, finalTurn: st.turn, evaluation: this.evaluation(), secondary: secondaryMetricsES(this.cfg, st),
      stateHash: stateHashES(st), completedAt: this.finished ? new Date().toISOString() : null,
    };
  }
}

export interface ESRunResult { summary: ESExperimentSummary; rows: ESRow[]; events: ESEvent[]; decisions: ESDecisionRecord[]; state: ESState }

export async function runESExperiment(cfg: ESConfig, adapter: ESAIAdapter, opts: { untilTurn?: number; hooks?: ESStepHooks } = {}): Promise<ESRunResult> {
  const exp = new ESExperiment(cfg, adapter);
  const rows: ESRow[] = []; const events: ESEvent[] = []; const decisions: ESDecisionRecord[] = [];
  await exp.run({ untilTurn: opts.untilTurn, hooks: opts.hooks, sink: { onTurn: rec => { rows.push(rec.row); events.push(...rec.events); decisions.push(...rec.decisions); } } });
  return { summary: exp.summary(), rows, events, decisions, state: exp.state };
}
