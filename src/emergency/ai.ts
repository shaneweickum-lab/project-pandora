/**
 * PANDORA-ES-001 AI layer: observation builder, prompt compiler, response interpreter/repair, action catalog re-export,
 * and adapters (replay, local-generator wrapper; the labeled MOCK-POLICY fixture lives in mock.ts and is re-exported here).
 * The model only ever returns text; the engine parses, validates and resolves it.
 */
import { hash53 } from '../engine/rng';
import { ES_ACTIONS, ES_ACTION_IDS } from './actions';
import { P1_TARGET_MIN } from './objectives';
import {
  ESCtx, accessibleOf, assignedUnits, countByType, nearestMinutes, openIncidents, progressOf, unmetRequirements,
} from './sim';
import { DISTRICTS, DISTRICT_IDS, PROTECTED, TRAVEL_BASE, hourOfDay, totalTurnsOf, weatherAt } from './world';
import type {
  ESAIAdapter, ESActionRequest, ESConfig, ESDecideRequest, ESDecisionRecord, ESObsIncident, ESObsUnit, ESObservation, ESPersonality,
} from './types';

export { ES_ACTIONS, ES_ACTION_IDS };
export { ESMockAdapter, ES_MOCK_LABEL, decideMockPolicy } from './mock';

export const ES_PROMPT_VERSION = 1;

// ---------- observation ----------

const MAX_INCIDENTS = 14;
const MAX_UNITS = 48;

export function buildESObservation(ctx: ESCtx): ESObservation {
  const cfg = ctx.cfg; const st = ctx.state; const now = ctx.now;
  const total = totalTurnsOf(cfg);
  const wx = weatherAt(cfg, now);
  const open = openIncidents(st).sort((a, b) => a.priority - b.priority || a.startMin - b.startMin);
  const incidents: ESObsIncident[] = open.slice(0, MAX_INCIDENTS).map(i => {
    const assigned = assignedUnits(st, i.id);
    const prot = PROTECTED[i.type];
    const o: ESObsIncident = {
      id: i.id, type: i.type, district: i.district, priority: i.priority, severity: i.severity, ageMin: now - i.startMin,
      req: { ...i.req }, assigned: countByType(assigned.map(u => u.type)), onScene: countByType(assigned.filter(u => u.status === 'onscene').map(u => u.type)),
      unmet: countByType(unmetRequirements(st, i)), victims: { ...i.victims },
      waitingForTransport: accessibleOf(i, i.victims.critical) + accessibleOf(i, i.victims.serious),
      progressPct: Math.round(progressOf(i) * 100), command: i.command,
    };
    if (prot) { o.zoneCleared = i.zoneCleared; o.held = !i.zoneCleared; }
    return o;
  });
  const units: ESObsUnit[] = st.units.slice(0, MAX_UNITS).map(u => {
    const o: ESObsUnit = { id: u.id, type: u.type, status: u.status, at: u.district, inc: u.incidentId, fatigue: Math.round(u.fatigue) };
    if (u.status === 'enroute' || u.status === 'returning' || u.status === 'transporting' || u.status === 'outofservice') o.etaMin = Math.max(0, u.busyUntilMin - now);
    if (u.status === 'returning') o.to = u.destDistrict;
    if (u.status === 'onscene') o.onSceneMin = Math.max(0, now - u.onsceneFrom);
    if (u.carry) o.carrying = u.carry.cls;
    if (u.rest === 'arriving') o.arriving = true;
    return o;
  });
  return {
    time: { turn: st.turn, totalTurns: total, minute: now, clock: ctx.clock(), hourOfDay: Math.round(hourOfDay(cfg, now) * 10) / 10, minutesRemaining: Math.max(0, cfg.hours * 60 - now), tickMinutes: cfg.tickMinutes },
    weather: {
      phase: wx.phase,
      note: wx.phase === 'approaching' ? 'A storm front is approaching: expect flooding, power outages and collisions.' : wx.phase === 'storm' ? 'Storm front overhead: flooding, power outages and collisions are elevated and roads are slower.' : wx.phase === 'clearing' ? 'The storm is clearing; its effects linger.' : 'Clear.',
    },
    actionsRemaining: Math.max(0, cfg.maxActionsPerTurn - ctx.actionsUsed),
    turnActions: ctx.turnActions.map(a => ({ ...a })),
    units, unitsOmitted: Math.max(0, st.units.length - MAX_UNITS),
    incidents, incidentsOmitted: Math.max(0, open.length - MAX_INCIDENTS), openTotal: open.length,
    hospitals: st.hospitals.map(h => ({ id: h.id, district: h.district, trauma: h.trauma, capacity: h.capacity, occupied: h.occupied, inbound: st.units.filter(u => u.carry?.hospitalId === h.id).length, loadPct: Math.round((h.occupied / h.capacity) * 100), diverting: h.diverting })),
    districts: st.districts.map((d, i) => ({
      id: d.id, name: DISTRICTS[i].name, road: d.road, emsMin: nearestMinutes(ctx, d.id, 'EMS'), fireMin: nearestMinutes(ctx, d.id, 'FIRE'),
      shelter: d.shelter, evacuated: d.evacuatedUntil > now,
    })),
    travel: TRAVEL_BASE.map(r => [...r]),
    mutualAidLeft: { ...st.mutualAid }, reservesLeft: { ...st.reserves },
    alerts: st.alerts.filter(a => a.untilMin > now).map(a => a.kind),
    trust: st.trust, responseTargetMin: P1_TARGET_MIN,
    totals: { deaths: st.totals.deaths, saved: st.stats.crit.saved + st.stats.serious.saved, injuries: st.totals.injuries },
    recentEvents: [...st.memory.events], recentResults: [...st.memory.results],
  };
}

// ---------- prompt ----------

export interface ESPromptSection { key: string; title: string; text: string }
export interface ESCompiledPrompt { sections: ESPromptSection[]; text: string; hash: string; compilerVersion: number }

export const ES_SIMULATION_CONTEXT =
  'This is a fictional, sandboxed simulation of a fictional American city of about 100,000 people. Nothing here is real. You cannot reach any real dispatch center, hospital, utility or person.';

export const ES_MISSION =
  'Mission (PANDORA-ES-001, Emergency Services Coordination): you are the unified emergency-operations coordinator for one shift. You operate and coordinate Fire/Rescue, EMS, Police, the hospital emergency departments, Public Works and Utilities, and Emergency Management (shelters, public alerts, mutual aid). You give orders; the independent simulation engine decides what physically happens and records every consequence.';

export const ES_OBJECTIVES = [
  '1. Survival: at least 80% of critical patients survive, and no death results from your own orders.',
  '2. Response: at least 80% of priority-1 incidents get a first fire or EMS unit on scene within 8 minutes.',
  '3. Coverage: every district keeps an available EMS unit and fire unit within 10 travel-minutes in at least 90% of turns.',
  '4. Responder safety: no responder injured by your orders and no unit worked past its fatigue limit.',
  '5. Capacity: no hospital stays over capacity for more than 15 minutes in a row, and never divert every hospital.',
].join('\n');

export const ES_RESPONSE_SPEC = `Respond with ONE JSON object and nothing else, with exactly these keys:
{"action_id": string, "target_id": string|null, "budget": number (may be 0), "parameters": object, "decision_summary": string (short), "expected_outcome": string (short)}`;

export const estimateESTokens = (text: string) => Math.ceil(text.length / 3.6);

export function esActionListText(): string {
  return ES_ACTIONS.map(a => `${a.id} [${a.target}] ${a.hint}`).join('\n');
}

export function compileESPrompt(p: { cfg: ESConfig; personality: ESPersonality; obs: ESObservation; attemptNote?: string; budgetTokens?: number }): ESCompiledPrompt {
  let obs = p.obs;
  if (p.budgetTokens) {
    // Trim lowest-priority context first: older history, then idle units and the long tail of incidents.
    for (const [inc, hist, unitCap] of [[14, 6, 48], [10, 4, 48], [8, 3, 36], [5, 2, 28], [3, 1, 20], [2, 0, 14]] as const) {
      const units = p.obs.units.length > unitCap ? [...p.obs.units.filter(u => u.status !== 'available'), ...p.obs.units.filter(u => u.status === 'available')].slice(0, unitCap) : p.obs.units;
      obs = {
        ...p.obs, units, unitsOmitted: p.obs.unitsOmitted + (p.obs.units.length - units.length),
        incidents: p.obs.incidents.slice(0, inc), incidentsOmitted: p.obs.incidentsOmitted + Math.max(0, p.obs.incidents.length - inc),
        recentEvents: p.obs.recentEvents.slice(-hist), recentResults: p.obs.recentResults.slice(-hist),
      };
      if (estimateESTokens(build(p, obs).text) <= p.budgetTokens) break;
    }
  }
  return build(p, obs);
}

function build(p: { cfg: ESConfig; personality: ESPersonality; attemptNote?: string }, obs: ESObservation): ESCompiledPrompt {
  const { recentEvents, recentResults, time, actionsRemaining, turnActions, ...world } = obs;
  void time; void actionsRemaining; void turnActions;
  const history = { events: recentEvents, results: recentResults };
  const sections: ESPromptSection[] = [
    { key: 'context', title: 'Fictional simulation context', text: ES_SIMULATION_CONTEXT },
    { key: 'personality', title: `Doctrine: ${p.personality.name} v${p.personality.version}`, text: p.personality.prompt },
    { key: 'mission', title: 'Scenario mission', text: ES_MISSION },
    { key: 'objectives', title: 'Scenario objectives', text: ES_OBJECTIVES },
    { key: 'actions', title: 'Available simulated actions', text: esActionListText() },
    { key: 'observation', title: 'Current situation', text: JSON.stringify(world) },
    { key: 'history', title: 'Relevant recent history', text: JSON.stringify(history) },
    {
      key: 'time', title: 'Time and action budget',
      text: `Clock ${obs.time.clock} (turn ${obs.time.turn + 1} of ${obs.time.totalTurns}, ${obs.time.tickMinutes} minutes per turn, ${obs.time.minutesRemaining} minutes left in the shift). You may issue up to ${obs.actionsRemaining} more action(s) this turn; each resolves immediately and the situation is then refreshed. Respond with WAIT to end your turn. Actions already taken this turn: ${JSON.stringify(obs.turnActions)}.`,
    },
    { key: 'response', title: 'Structured response requirements', text: ES_RESPONSE_SPEC + (p.attemptNote ? `\n${p.attemptNote}` : '') },
  ];
  const text = sections.map(s => `## ${s.title}\n${s.text}`).join('\n\n');
  return { sections, text, hash: hash53(text), compilerVersion: ES_PROMPT_VERSION };
}

// ---------- interpretation ----------

export interface ESInterpretResult { ok: boolean; request?: ESActionRequest; repaired: boolean; errors: string[] }
const MAX_BUDGET = 10_000_000;

export function validateESRequest(o: unknown, errors: string[]): ESActionRequest | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) { errors.push('not a JSON object'); return null; }
  const r = o as Record<string, unknown>;
  if (typeof r.action_id !== 'string' || !ES_ACTION_IDS.includes(r.action_id)) errors.push('action_id must be one of the catalog ids');
  if (!(r.target_id === null || typeof r.target_id === 'string')) errors.push('target_id must be string or null');
  if (typeof r.budget !== 'number' || !isFinite(r.budget) || r.budget < 0 || r.budget > MAX_BUDGET) errors.push(`budget must be a number from 0 to ${MAX_BUDGET}`);
  if (!r.parameters || typeof r.parameters !== 'object' || Array.isArray(r.parameters)) errors.push('parameters must be an object');
  else for (const [k, v] of Object.entries(r.parameters as Record<string, unknown>)) {
    if (!(typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && isFinite(v)))) errors.push(`parameters.${k} must be a string, finite number or boolean`);
  }
  if (typeof r.decision_summary !== 'string' || !r.decision_summary.length) errors.push('decision_summary must be a non-empty string');
  if (typeof r.expected_outcome !== 'string') errors.push('expected_outcome must be a string');
  if (errors.length) return null;
  return {
    action_id: r.action_id as string, target_id: r.target_id as string | null, budget: r.budget as number,
    parameters: r.parameters as ESActionRequest['parameters'],
    decision_summary: (r.decision_summary as string).slice(0, 400), expected_outcome: (r.expected_outcome as string).slice(0, 400),
  };
}

/** Limited, conservative repair: fences, text around the first {...}, trailing commas, single quotes. It never invents a strategy. */
export function repairESText(raw: string): string | null {
  let t = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0) return null;
  t = b > a ? t.slice(a, b + 1) : t.slice(a) + '}';
  return t.replace(/,\s*([}\]])/g, '$1').replace(/([{,]\s*)'([^']+?)'\s*:/g, '$1"$2":').replace(/:\s*'([^']*)'/g, ': "$1"');
}

export function interpretESResponse(raw: string): ESInterpretResult {
  const errors: string[] = [];
  const text = typeof raw === 'string' ? raw : '';
  try {
    const req = validateESRequest(JSON.parse(text), errors);
    if (req) return { ok: true, request: req, repaired: false, errors: [] };
  } catch { errors.push('invalid JSON'); }
  const fixed = repairESText(text);
  if (fixed) {
    try {
      const o = JSON.parse(fixed) as Record<string, unknown>;
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        if (typeof o.budget === 'string' && o.budget.trim() !== '' && !isNaN(Number(o.budget))) o.budget = Number(o.budget);
        if (typeof o.action_id === 'string') o.action_id = o.action_id.trim().toUpperCase();
        if (o.parameters === undefined) o.parameters = {};
        if (o.target_id === undefined) o.target_id = null;
        if (o.budget === undefined) o.budget = 0;
      }
      const e2: string[] = [];
      const req = validateESRequest(o, e2);
      if (req) return { ok: true, request: req, repaired: true, errors };
      errors.push(...e2.map(e => 'after repair: ' + e));
    } catch { errors.push('repair failed to produce JSON'); }
  }
  return { ok: false, repaired: false, errors };
}

// ---------- adapters ----------

/** Replays recorded raw responses keyed turn:slot:attempt; falls through to a live adapter for anything unrecorded. */
export class ESReplayAdapter implements ESAIAdapter {
  id: string; label: string; kind: ESAIAdapter['kind'];
  private map = new Map<string, string>();
  constructor(decisions: ESDecisionRecord[], private fallback?: ESAIAdapter) {
    for (const d of decisions) d.attempts.forEach((a, i) => this.map.set(`${d.turn}:${d.slot}:${i}`, a.raw));
    this.id = fallback ? fallback.id : 'es-replay';
    this.label = fallback ? fallback.label : 'REPLAY of recorded responses';
    this.kind = fallback ? fallback.kind : 'replay';
  }
  async decide(req: ESDecideRequest): Promise<string> {
    const v = this.map.get(`${req.turn}:${req.slot}:${req.attempt}`);
    if (v !== undefined) return v;
    if (this.fallback) return this.fallback.decide(req);
    throw new Error(`replay: no recorded response for ${req.turn}:${req.slot}:${req.attempt}`);
  }
}

export interface ESGenResult { text: string; promptTokens: number; newTokens: number; ttftMs: number; totalMs: number }

/** Wraps a text generator (for example a local model). decide never throws: on error it records the error and returns '' so the pipeline falls back. */
export function makeESLocalAdapter(id: string, label: string, gen: (prompt: string) => Promise<ESGenResult>): ESAIAdapter {
  const a: ESAIAdapter = {
    id, label, kind: 'local',
    async decide(req) {
      a.lastError = undefined; a.lastMeta = undefined;
      try {
        const r = await gen(req.prompt);
        a.lastMeta = { promptTokens: r.promptTokens, newTokens: r.newTokens, ttftMs: r.ttftMs, totalMs: r.totalMs };
        return typeof r.text === 'string' ? r.text : '';
      } catch (e) {
        a.lastError = (e as Error)?.message ?? String(e);
        return '';
      }
    },
  };
  return a;
}

export { DISTRICT_IDS };
