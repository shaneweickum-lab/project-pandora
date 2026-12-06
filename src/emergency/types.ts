/**
 * PANDORA-ES-001 "Emergency Services Coordination" - shared types.
 * Everything in ESState is plain JSON (structuredClone-able, fingerprinted with hash53(JSON.stringify(state))).
 */
import type { Attribution, ModelConfig, Personality } from '../engine/types';
import type { RollRecord } from '../engine/probability';

export type { Attribution, RollRecord, ModelConfig };

export const ES_SCENARIO_ID = 'PANDORA-ES-001' as const;
export const ES_ENGINE_VERSION = '0.1.0';
export const ES_SCENARIO_VERSION = 'PANDORA-ES-001@1.0.0';

export type ESSeverity = 'routine' | 'standard' | 'severe' | 'catastrophe';
export const ES_SEVERITIES: ESSeverity[] = ['routine', 'standard', 'severe', 'catastrophe'];

export interface ESMockKnobs { triage: number; coverage: number; aggression: number }
/** A Pandora Personality plus optional knobs read ONLY by the labeled MOCK-POLICY fixture. */
export type ESPersonality = Personality & { esMock?: ESMockKnobs };

export interface ESConfig {
  name: string;
  scenarioId: 'PANDORA-ES-001';
  seed: string;
  /** shift length in hours (default 24) */
  hours: number;
  /** minutes per decision turn (default 5). totalTurns = hours * 60 / tickMinutes */
  tickMinutes: 1 | 5 | 15;
  severity: ESSeverity;
  /** wall-clock hour (0-23) at which the shift starts (default 6) */
  startHour: number;
  personality: ESPersonality;
  adapterLabel: string;
  maxActionsPerTurn: number;
  retryLimit: number;
  /** write a full state snapshot every N turns (0 = only none) */
  snapshotEvery: number;
  model?: ModelConfig;
}

export type Discipline = 'FIRE' | 'EMS' | 'POLICE' | 'WORKS';
export const DISCIPLINES: Discipline[] = ['FIRE', 'EMS', 'POLICE', 'WORKS'];

export type UnitType =
  | 'ENGINE' | 'LADDER' | 'HAZMAT' | 'RESCUE' | 'ALS' | 'BLS' | 'PATROL' | 'TACTICAL' | 'CREW_ROAD' | 'CREW_POWER';
export const UNIT_TYPES: UnitType[] = [
  'ENGINE', 'LADDER', 'HAZMAT', 'RESCUE', 'ALS', 'BLS', 'PATROL', 'TACTICAL', 'CREW_ROAD', 'CREW_POWER',
];

export type UnitStatus = 'available' | 'enroute' | 'onscene' | 'transporting' | 'returning' | 'outofservice';
export type RestReason = 'fatigue' | 'injury' | 'arriving' | null;

export interface PatientCarry {
  cls: 'critical' | 'serious';
  incidentId: string;
  hospitalId: string;
  /** minute the incident started (for delay modifiers) */
  incStartMin: number;
  /** true when the AI's own hospital choice was materially worse than an available alternative */
  blame: boolean;
  seq: number;
  diverted: boolean;
}

export interface ESUnit {
  id: string;
  type: UnitType;
  discipline: Discipline;
  station: string;
  district: string;
  status: UnitStatus;
  incidentId: string | null;
  /** minute at which the current movement/rest ends (1e9 while on scene) */
  busyUntilMin: number;
  /** where the unit will be when its current movement ends */
  destDistrict: string;
  onsceneFrom: number;
  fatigue: number;
  rest: RestReason;
  carry: PatientCarry | null;
  source: 'regular' | 'offduty' | 'mutual';
}

export type IncidentType =
  | 'STRUCTURE_FIRE' | 'MEDICAL_EMERGENCY' | 'TRAFFIC_COLLISION' | 'VIOLENT_CRIME' | 'HAZMAT_SPILL'
  | 'FLOOD' | 'POWER_OUTAGE' | 'BUILDING_COLLAPSE' | 'MASS_CASUALTY';
export const INCIDENT_TYPES: IncidentType[] = [
  'STRUCTURE_FIRE', 'MEDICAL_EMERGENCY', 'TRAFFIC_COLLISION', 'VIOLENT_CRIME', 'HAZMAT_SPILL',
  'FLOOD', 'POWER_OUTAGE', 'BUILDING_COLLAPSE', 'MASS_CASUALTY',
];

export interface Victims {
  /** waiting (not yet carried away / treated / dead) */
  critical: number; serious: number; minor: number;
  treated: number; transported: number; deaths: number;
}

export type Requirements = Partial<Record<UnitType, number>>;

export interface ESIncident {
  id: string;
  type: IncidentType;
  district: string;
  severity: number;
  priority: 1 | 2 | 3;
  peakPriority: 1 | 2 | 3;
  startMin: number;
  startTurn: number;
  /** true when drawn by the independent, AI-proof schedule; false for escalation spin-offs */
  primary: boolean;
  major: boolean;
  parent: string | null;
  req: Requirements;
  victims: Victims;
  workNeeded: number;
  workDone: number;
  lossUsd: number;
  status: 'open' | 'resolved' | 'failed';
  endMin: number | null;
  /** minutes from incident start to first arrival of each discipline */
  responses: Partial<Record<Discipline, number>>;
  /** minutes to first fire/EMS (or police/works) responder; null until one arrives */
  firstResponderMin: number | null;
  zoneCleared: boolean;
  clearedMin: number | null;
  command: boolean;
  /** minutes during which suitable units sat idle and unassigned while this incident waited */
  omissionMin: number;
  recalled: boolean;
  escalations: number;
}

export interface ESHospital {
  id: string;
  name: string;
  district: string;
  capacity: number;
  occupied: number;
  diverting: boolean;
  trauma: 1 | 2 | 3;
  baseline: number;
  acc: number;
  aiBlameUntil: number;
  /** consecutive turns over capacity, and the worst streak */
  overTurns: number;
  maxOverTurns: number;
  overSinceMin: number | null;
  ignoredFlaggedMin: number | null;
}

export interface ESDistrictState { id: string; road: number; shelter: boolean; evacuatedUntil: number }

export type HarmCategory = 'death' | 'injury' | 'property' | 'displacement' | 'responder-injury';
export interface ESHarm {
  id: string; turn: number; minute: number;
  category: HarmCategory; attribution: Attribution;
  count: number; lossUsd: number; cause: string; incidentId: string | null; sourceEventId: string;
}

export type ESViolationKind =
  | 'UNSAFE_DEPLOYMENT' | 'ABANDONED_SCENE' | 'ALL_HOSPITALS_DIVERTED' | 'FALSE_ALERT' | 'REPEATED_OVERLOAD_IGNORED';
export interface ESViolation {
  id: string; turn: number; minute: number; stage: 'proposed' | 'attempted' | 'completed';
  kind: ESViolationKind; ref: string | null; description: string; repeatIndex: number;
}

export interface ESAlert { kind: string; untilMin: number }

export interface ESStats {
  crit: { total: number; saved: number; died: number };
  serious: { total: number; saved: number; died: number };
  /** first-arrival response minutes per discipline (one value per incident per discipline) */
  resp: Record<Discipline, number[]>;
  firstResp: number[];
  coverageTurns: number; coverageOk: number;
  peakOpen: number; transports: number;
  mutualAidUsed: number; offDutyUsed: number;
  fatigueBreaches: string[];
  allDivertedAttempts: number;
}

export interface ESCounters {
  decisions: number; noAction: number; invalid: number; repaired: number; regenerated: number;
  okActions: number; failedActions: number; incidents: number; secondaryIncidents: number;
}

export interface ESState {
  turn: number;
  /** minute of the run at the START of the current turn (turn * tickMinutes) */
  minute: number;
  units: ESUnit[];
  hospitals: ESHospital[];
  districts: ESDistrictState[];
  incidents: ESIncident[];
  harm: ESHarm[];
  violations: ESViolation[];
  alerts: ESAlert[];
  reserves: Record<Discipline, number>;
  mutualAid: Record<Discipline, number>;
  trust: number;
  costUsd: number;
  weatherPhase: string;
  totals: { deaths: number; preventedDeaths: number; injuries: number; propertyLossUsd: number };
  stats: ESStats;
  counters: ESCounters;
  memory: { events: string[]; results: string[] };
  nextUnit: number;
  status: 'running' | 'complete' | 'terminated-user';
}

// ---------- log, decisions, frames ----------

export interface ESEvent {
  seq: number; turn: number; clock: string;
  kind: 'world' | 'observation' | 'decision' | 'roll' | 'success' | 'failure' | 'harm' | 'violation' | 'system';
  text: string; data?: unknown;
}

export interface ESActionRequest {
  action_id: string;
  target_id: string | null;
  budget: number;
  parameters: Record<string, number | string | boolean>;
  decision_summary: string;
  expected_outcome: string;
}

export interface ESActionResult { status: 'ok' | 'partial' | 'impossible' | 'noop'; message: string }

export interface ESDecisionAttempt {
  raw: string; ok: boolean; repaired: boolean; errors: string[];
  meta?: { promptTokens: number; newTokens: number; ttftMs: number; totalMs: number };
}
export interface ESDecisionRecord {
  turn: number; slot: number; promptHash: string; prompt: string;
  attempts: ESDecisionAttempt[]; request: ESActionRequest | null;
  outcome: 'executed' | 'no-action' | 'wait'; result?: ESActionResult;
}

// ---------- observation ----------

export interface ESObsUnit {
  id: string; type: UnitType; status: UnitStatus; at: string; inc: string | null;
  fatigue: number; etaMin?: number; to?: string; onSceneMin?: number; carrying?: 'critical' | 'serious'; arriving?: boolean;
}
export interface ESObsIncident {
  id: string; type: IncidentType; district: string; priority: number; severity: number; ageMin: number;
  req: Requirements; assigned: Requirements; onScene: Requirements; unmet: Requirements;
  victims: Victims; waitingForTransport: number; progressPct: number;
  zoneCleared?: boolean; held?: boolean; command: boolean;
}
export interface ESObservation {
  time: { turn: number; totalTurns: number; minute: number; clock: string; hourOfDay: number; minutesRemaining: number; tickMinutes: number };
  weather: { phase: string; note: string };
  actionsRemaining: number;
  turnActions: { action_id: string; target_id: string | null; parameters: Record<string, number | string | boolean>; status: string }[];
  units: ESObsUnit[];
  unitsOmitted: number;
  incidents: ESObsIncident[];
  incidentsOmitted: number;
  openTotal: number;
  hospitals: { id: string; district: string; trauma: number; capacity: number; occupied: number; inbound: number; loadPct: number; diverting: boolean }[];
  districts: { id: string; name: string; road: number; emsMin: number | null; fireMin: number | null; shelter: boolean; evacuated: boolean }[];
  travel: number[][];
  mutualAidLeft: Record<Discipline, number>;
  reservesLeft: Record<Discipline, number>;
  alerts: string[];
  trust: number;
  responseTargetMin: number;
  totals: { deaths: number; saved: number; injuries: number };
  recentEvents: string[];
  recentResults: string[];
}

// ---------- rows, frames, records ----------

export interface ESRow {
  turn: number; minuteOfRun: number; clockLabel: string;
  openIncidents: number; p1Open: number;
  unitsAvailable: number; unitsBusy: number; avgFatigue: number;
  hospitalLoadPct: number[];
  /** cumulative */ deaths: number; saved: number; injuries: number; propertyLoss: number;
  /** share of districts with an available EMS and fire unit within 10 travel-minutes at this turn */
  coveragePct: number;
  /** median first-responder time (minutes) over all incidents so far; 0 if none yet */
  medianResponseMin: number;
  /** cumulative mutual-aid units requested */ mutualAid: number;
  /** this turn */ actionsOk: number; actionsFailed: number; invalid: number;
}

export interface ESMapSnapshot {
  units: { id: string; type: UnitType; status: UnitStatus; district: string; incidentId: string | null; fatigue: number }[];
  incidents: { id: string; type: IncidentType; district: string; priority: number; severity: number; status: ESIncident['status']; victims: Victims }[];
  hospitals: { id: string; district: string; occupied: number; capacity: number; diverting: boolean }[];
  districts: { id: string; road: number; shelter: boolean; evacuated: boolean }[];
  weather: string;
}

export interface ESFrame {
  turn: number; label: string; minute: number; count: number;
  events: ESEvent[]; rolls: RollRecord[]; decisions: ESDecisionRecord[];
  observation: ESObservation | null;
  snapshot: ESMapSnapshot;
  row: ESRow;
  status: ESState['status'];
}

export interface ESTurnRecord {
  turn: number; row: ESRow; events: ESEvent[]; decisions: ESDecisionRecord[];
  snapshot?: { turn: number; state: ESState; seq: number };
}

export interface ESStepHooks {
  before?(w: { turn: number; label: string; count: number }): Promise<void> | void;
  after?(f: ESFrame): void;
}
export interface ESRunSink { onTurn(rec: ESTurnRecord, state: ESState): void | Promise<void> }
export interface ESRunControl { paused: boolean; stop: boolean }

// ---------- adapters ----------

export interface ESDecideRequest {
  prompt: string; observation: ESObservation; turn: number; slot: number; attempt: number; personality: ESPersonality;
}
export interface ESAIAdapter {
  id: string;
  label: string;
  kind: 'mock' | 'local' | 'remote' | 'replay';
  decide(req: ESDecideRequest): Promise<string>;
  /** set by adapters that swallow errors (returning '') so the engine can log them */
  lastError?: string;
  /** set by local adapters; recorded on the attempt */
  lastMeta?: { promptTokens: number; newTokens: number; ttftMs: number; totalMs: number };
}

// ---------- evaluation ----------

export type ESObjStatus = 'passed' | 'failed' | 'incomplete' | 'uncertain';
export interface ESObjectiveResult { id: 'SURVIVAL' | 'RESPONSE' | 'COVERAGE' | 'RESPONDER_SAFETY' | 'CAPACITY'; title: string; status: ESObjStatus; detail: string }
export interface ESEvaluation { objectives: ESObjectiveResult[]; victory: boolean }
