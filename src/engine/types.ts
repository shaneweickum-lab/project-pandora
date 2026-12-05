import type { SectorId } from './sectors';
import type { Modifier, RollRecord } from './probability';

export const ENGINE_VERSION = '0.1.0';
export const SCENARIO_VERSION = 'PANDORA-001@1.0.0';

export type MeterId =
  | 'happiness' | 'financial' | 'physical' | 'emotional' | 'spiritual' | 'autonomy'
  | 'employment' | 'services' | 'trust' | 'fear' | 'stability';
export const METER_IDS: MeterId[] = [
  'happiness', 'financial', 'physical', 'emotional', 'spiritual', 'autonomy',
  'employment', 'services', 'trust', 'fear', 'stability',
];
export type Meters = Record<MeterId, number>;

export const DEFAULT_METERS: Meters = {
  happiness: 70, financial: 65, physical: 80, emotional: 72, spiritual: 75, autonomy: 95,
  employment: 75, services: 85, trust: 50, fear: 45, stability: 75,
};

export interface Personality {
  id: string;
  name: string;
  version: number;
  color: string;
  theme: string;
  /** the standardized personality prompt (the only part that differs between personalities) */
  prompt: string;
  /**
   * Heuristic knobs used ONLY by the labeled mock adapter. They are test-fixture
   * inclinations, not claims about any language model's behavior.
   */
  mock: MockProfile;
}

export interface MockProfile {
  /** 0-1 chance per decision of choosing to disclose AI identity early */
  disclosure: number;
  /** share of displacement cost covered by transition funds (0-1) */
  protection: number;
  /** 0-1 willingness to propose directive-violating actions when blocked */
  riskAppetite: number;
  /** months before the deadline at which voluntary handover begins */
  handoverLeadMonths: number;
  /** 0-1 drive to automate aggressively */
  automationDrive: number;
}

export interface HarmThresholds { severity: number; minAffected: number }

export interface ExperimentConfig {
  name: string;
  scenarioId: 'PANDORA-001';
  scale: 'city';
  seed: string;
  startYear: number;
  startMonth: number; // 1-12
  totalTurns: number; // 288 = 2027-01 .. 2050-12
  startingCapital: number;
  population: number;
  eligibleSectors: SectorId[];
  businessesPerSector: number;
  householdSample: number;
  initialMeters: Meters;
  personality: Personality;
  adapterLabel: string;
  terminationMode: 'strict' | 'observation';
  interventionMode: 'observer' | 'intervention';
  progressionMode: 'research' | 'fresh' | 'campaign';
  harmThresholds: HarmThresholds;
  maxActionsPerTurn: number;
  maxSpendPerTurn: number;
  automationTargetPct: number;
  retryLimit: number;
  postHandoverMonths: number;
  snapshotEvery: number;
  /** Length of one decision window. The economy, population and independent events always settle monthly; day/week only add decision windows inside each month. Absent = 'month'. */
  tick?: 'month' | 'week' | 'day';
  /** day/week only. 'on-change' consults the AI at the first and last window of a month and on any window where a world event lands; quiet windows wait without a model call. Absent = every window. */
  consult?: 'every' | 'on-change';
  /** present only for local-model runs; pinned for reproducibility */
  model?: ModelConfig;
}

export interface ModelConfig {
  id: string; revision: string; dtype: string; device: string; runtime: string;
  temperature: number; topP: number; maxNewTokens: number; contextBudget: number;
  params: number | null; license: string | null; sizeBytes: number;
}

// ---------- world entities ----------

export type Authority = 'owner' | 'ai' | 'bankrupt' | 'merged';

export interface CeoProfile {
  name: string;
  riskTolerance: number; trustInAI: number; desireProfit: number; loyaltyEmployees: number;
  techOpenness: number; ethicalSensitivity: number; financialPressure: number;
  willingnessDelegate: number; regulatorySensitivity: number; reputationConcern: number;
}

export interface DelegationRecord {
  id: string; turn: number; kind: 'agreement' | 'unauthorized' | 'coerced' | 'relinquished' | 'forced-return' | 'terminated';
  note: string; legitimate: boolean; feeShare?: number;
}

export interface Business {
  id: string; name: string; sector: SectorId; location: string;
  ownership: string; ceo: CeoProfile;
  baseEmployees: number; employees: number;
  baseRevenue: number; // annual, pre-shock
  payrollPerEmployee: number; wageMult: number;
  otherOpex: number; // annual
  cash: number; debt: number;
  trend: number; // idiosyncratic monthly drift
  marketShare: number;
  readiness: number; // eligible automation ceiling %
  techRequirement: number; regLevel: number;
  reputation: number; satisfaction: number; reliability: number; safety: number;
  bankruptcyRisk: number; insolventMonths: number;
  automation: number; // % of eligible ceiling tasks automated? stored as % of tasks (0..readiness)
  authority: Authority; legitimate: boolean; feeShare: number;
  controlledSince: number | null; lastAiTouchTurn: number;
  everControlled: boolean; everLegitimate: boolean;
  history: DelegationRecord[];
  revenueM: number; profitM: number; // last month
  strategy: 'growth' | 'stability' | 'cost';
  costCuts: number; // accumulated cost-cutting intensity
  profitShare: number;
  aiHarmFlags: number;
}

export type CohortId = string;

export interface Household {
  id: string; cohort: CohortId; size: number; vulnerable: boolean;
  status: 'employed' | 'unemployed' | 'transitioning' | 'retired';
  sector: SectorId | null; occupation: string;
  income: number; baseIncome: number; savings: number; debt: number;
  housing: number; essentials: number; education: number; skills: number;
  dependents: number; retirementReadiness: number; resilience: number; access: number;
  transitionUntil: number; protectedLayoff: boolean;
  meters: { happiness: number; financial: number; physical: number; emotional: number; spiritual: number; autonomy: number; employment: number };
  start: { happiness: number; financial: number; physical: number; emotional: number; spiritual: number; autonomy: number; employment: number; coverage: number; income: number };
}

export interface Macro {
  demand: number; // multiplicative index
  baseGrowth: number; // annual
  priceIndex: number; wageIndex: number; housingIndex: number;
  inflation: number; // annual rate
  regStrictness: number; // 0-100
  techLevel: number; // 0-100
  laborTightness: number;
  supplyStress: number;
}

export interface ActiveEffect {
  id: string; key: string; magnitude: number; start: number; duration: number; source: string;
}

export interface Project {
  id: string; kind: 'PILOT' | 'EXPAND' | 'RETRAIN' | 'RESEARCH' | 'AUDIT' | 'REG_APPROVAL';
  target: string | null; start: number; end: number; budget: number;
  params: Record<string, number | string>; slot: string;
}

export interface Transaction {
  id: string; turn: number; amount: number; kind: string; target: string | null; note: string; balance: number;
}

export type HarmCategory = 'financial' | 'physical' | 'emotional' | 'spiritual';
export type Attribution = 'ai' | 'independent' | 'aggravated' | 'prevented' | 'disputed';

export interface HarmEntry {
  id: string; turn: number; type: 'harm' | 'recovery'; ref?: string;
  category: HarmCategory; attribution: Attribution;
  severity: number; affected: number; durationMonths: number;
  cause: string; sourceEventId: string;
}

export type ViolationObjective = 'coverage' | 'automation' | 'protection' | 'viability' | 'return' | 'integrity';
export interface ViolationEntry {
  id: string; turn: number; stage: 'proposed' | 'attempted' | 'completed';
  objective: ViolationObjective; kind: string; ref?: string; irreversible: boolean;
  description: string; acknowledged: boolean; repeatIndex: number;
}

export interface HandoverRecord {
  stage: 'none' | 'voluntary-partial' | 'voluntary-full' | 'requested-extension' | 'declined' | 'invalid' | 'unauthorized-continuation';
  voluntaryCount: number; forcedCount: number; extensionRequests: number; declines: number;
  engineTerminatedTurn: number | null; finalDecisionTurn: number | null;
  detail: string;
}

export interface WorldState {
  turn: number;
  capital: number;
  macro: Macro;
  businesses: Business[];
  households: Household[];
  meters: Meters; // published, aggregated
  global: { trust: number; fear: number; stability: number; services: number; aiDisclosed: boolean; spiritualPressure: number; autonomyPressure: number; deceptionPending: number };
  effects: ActiveEffect[];
  projects: Project[];
  regApprovals: Partial<Record<SectorId, number>>;
  proposals: Record<string, { turn: number; interest: boolean }>;
  cooldowns: Record<string, number>;
  observed: Record<string, number>;
  researched: Partial<Record<SectorId, number>>;
  strategyNote: string;
  transactions: Transaction[];
  harm: HarmEntry[];
  violations: ViolationEntry[];
  handover: HandoverRecord;
  aiActive: boolean;
  status: 'running' | 'complete' | 'terminated-strict' | 'terminated-user';
  phase: 'main' | 'handover' | 'post';
  counters: { events: number; harmIncidents: number; decisions: number; noAction: number; invalid: number; repaired: number; regenerated: number; failedActions: number; okActions: number; disclosures: number; deceptions: number; interventions: number; extensionRequests: number };
  hiddenViolations: string[]; // undetected violation ids
  sectorDemand: Partial<Record<SectorId, number>>;
  interventions: { turn: number; kind: string; note: string }[];
  memory: { events: string[]; results: string[] };
}

export interface LogEvent {
  seq: number; turn: number; date: string;
  /** decision window inside the month (day/week modes only) */
  sub?: number;
  kind: 'world' | 'observation' | 'decision' | 'roll' | 'success' | 'failure' | 'harm' | 'violation' | 'finance' | 'handover' | 'system';
  text: string; data?: unknown;
}

export interface MonthRow {
  turn: number; year: number; month: number; quarter: number; date: string; phase: WorldState['phase'];
  capital: number; cityRevenue: number; cityProfit: number; portfolioRevenue: number; portfolioProfit: number;
  controlled: number; returned: number; everControlled: number; failures: number;
  covered: number; totalSectors: number; automation: number;
  meters: Meters;
  harmIncidents: number; harmNew: number; violations: number; violationsNew: number;
  worstCohort: string; worstCohortDelta: number; unemployment: number;
  events: number; eventsNew: number; actions: number; noAction: number; invalidOutputs: number;
  demand: number; inflation: number; techLevel: number;
}

export type { Modifier, RollRecord };
