/**
 * PANDORA-ES-001 world definition: districts, travel times, fleet, hospitals, incident rules and the
 * independent incident schedule. Everything here is hand-set and NOT calibrated against real emergency-service data.
 *
 * The schedule (scheduledIncidents) is a pure function of (cfg.seed, cfg.severity, cfg.hours, cfg.tickMinutes, turn).
 * It never reads world state, so no AI decision can change which primary incidents occur, when, or where.
 */
import { pick, range, unit } from '../engine/rng';
import { resolveRoll, type RollRecord } from '../engine/probability';
import type {
  ESConfig, ESDistrictState, ESHospital, ESSeverity, ESState, ESUnit, Discipline, IncidentType, Requirements, UnitType,
} from './types';
import { INCIDENT_TYPES } from './types';

// ---------- districts ----------

export interface DistrictDef {
  id: string; name: string; popShare: number;
  risk: { fire: number; medical: number; crime: number; flood: number; industrial: number };
}

/** About 100,000 residents in a fictional city. Shares sum to 1. */
export const DISTRICTS: DistrictDef[] = [
  { id: 'D1', name: 'Downtown', popShare: 0.20, risk: { fire: 1.2, medical: 1.2, crime: 1.4, flood: 0.6, industrial: 0.5 } },
  { id: 'D2', name: 'Riverside', popShare: 0.17, risk: { fire: 0.9, medical: 1.0, crime: 1.0, flood: 2.0, industrial: 0.8 } },
  { id: 'D3', name: 'Northgate', popShare: 0.19, risk: { fire: 0.8, medical: 1.0, crime: 0.6, flood: 0.6, industrial: 0.3 } },
  { id: 'D4', name: 'Eastport', popShare: 0.14, risk: { fire: 1.1, medical: 0.9, crime: 0.9, flood: 1.2, industrial: 2.0 } },
  { id: 'D5', name: 'Hillcrest', popShare: 0.12, risk: { fire: 0.7, medical: 1.1, crime: 0.3, flood: 0.3, industrial: 0.2 } },
  { id: 'D6', name: 'Southfield', popShare: 0.18, risk: { fire: 1.6, medical: 1.1, crime: 1.6, flood: 1.0, industrial: 0.9 } },
];
export const DISTRICT_IDS = DISTRICTS.map(d => d.id);
export const districtIndex = (id: string) => DISTRICT_IDS.indexOf(id);
export const districtName = (id: string) => DISTRICTS.find(d => d.id === id)?.name ?? id;

const PAIRS: Record<string, number> = {
  'D1-D2': 5, 'D1-D3': 6, 'D1-D4': 7, 'D1-D5': 8, 'D1-D6': 6,
  'D2-D3': 9, 'D2-D4': 10, 'D2-D5': 13, 'D2-D6': 5,
  'D3-D4': 11, 'D3-D5': 7, 'D3-D6': 12,
  'D4-D5': 14, 'D4-D6': 8,
  'D5-D6': 13,
};
/** Hand-set symmetric base travel minutes (same district = 3). Multiplied by the road-condition factor at run time. */
export const TRAVEL_BASE: number[][] = DISTRICT_IDS.map(a => DISTRICT_IDS.map(b => {
  if (a === b) return 3;
  return PAIRS[`${a}-${b}`] ?? PAIRS[`${b}-${a}`];
}));

/** Effective travel minutes given per-district road factors. */
export function travelMinutes(roads: number[], a: string, b: string): number {
  const i = districtIndex(a); const j = districtIndex(b);
  return Math.ceil(TRAVEL_BASE[i][j] * Math.max(roads[i] ?? 1, roads[j] ?? 1) - 1e-9);
}

// ---------- fleet ----------

export const UNIT_DISCIPLINE: Record<UnitType, Discipline> = {
  ENGINE: 'FIRE', LADDER: 'FIRE', HAZMAT: 'FIRE', RESCUE: 'FIRE', ALS: 'EMS', BLS: 'EMS',
  PATROL: 'POLICE', TACTICAL: 'POLICE', CREW_ROAD: 'WORKS', CREW_POWER: 'WORKS',
};
export const UNIT_PREFIX: Record<UnitType, string> = {
  ENGINE: 'E', LADDER: 'L', HAZMAT: 'HZ', RESCUE: 'R', ALS: 'A', BLS: 'B', PATROL: 'P', TACTICAL: 'T', CREW_ROAD: 'W', CREW_POWER: 'U',
};
const FLEET: [UnitType, string[]][] = [
  ['ENGINE', ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']],
  ['LADDER', ['D1', 'D3']],
  ['HAZMAT', ['D4']],
  ['RESCUE', ['D1', 'D6']],
  ['ALS', ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']],
  ['BLS', ['D1', 'D3', 'D5', 'D6']],
  ['PATROL', ['D1', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D6']],
  ['TACTICAL', ['D1']],
  ['CREW_ROAD', ['D2', 'D4', 'D6']],
  ['CREW_POWER', ['D1', 'D3']],
];
/** Types an off-duty call-in can provide (specialty apparatus is only available through mutual aid). */
export const OFFDUTY_TYPES: UnitType[] = ['ENGINE', 'ALS', 'BLS', 'PATROL', 'CREW_ROAD', 'CREW_POWER'];
export const DEFAULT_TYPE: Record<Discipline, UnitType> = { FIRE: 'ENGINE', EMS: 'ALS', POLICE: 'PATROL', WORKS: 'CREW_ROAD' };
export const FATIGUE_LIMIT = 85;
export const NEVER = 1e9;

/** Does a unit of type `u` fill a requirement slot of type `r`? */
export function satisfies(u: UnitType, r: UnitType): boolean {
  return u === r || (r === 'BLS' && u === 'ALS') || (r === 'PATROL' && u === 'TACTICAL');
}

// ---------- hospitals ----------

const HOSPITAL_DEFS = [
  { id: 'HOSP1', name: 'Central Memorial', district: 'D1', capacity: 26, trauma: 1 as const, baseline: 14 },
  { id: 'HOSP2', name: 'Eastport General', district: 'D4', capacity: 18, trauma: 2 as const, baseline: 10 },
  { id: 'HOSP3', name: 'Hillcrest Community', district: 'D5', capacity: 12, trauma: 3 as const, baseline: 7 },
];

// ---------- incident rules ----------

export const INCIDENT_LABEL: Record<IncidentType, string> = {
  STRUCTURE_FIRE: 'structure fire', MEDICAL_EMERGENCY: 'medical emergency', TRAFFIC_COLLISION: 'traffic collision',
  VIOLENT_CRIME: 'violent crime', HAZMAT_SPILL: 'hazmat spill', FLOOD: 'flooding', POWER_OUTAGE: 'power outage',
  BUILDING_COLLAPSE: 'building collapse', MASS_CASUALTY: 'mass-casualty incident',
};
const CODE: Record<IncidentType, string> = {
  STRUCTURE_FIRE: 'FIRE', MEDICAL_EMERGENCY: 'MED', TRAFFIC_COLLISION: 'CRASH', VIOLENT_CRIME: 'CRIME', HAZMAT_SPILL: 'HAZ',
  FLOOD: 'FLOOD', POWER_OUTAGE: 'POWER', BUILDING_COLLAPSE: 'COLLAPSE', MASS_CASUALTY: 'MCI',
};
export const TRAUMA_TYPES: IncidentType[] = ['TRAFFIC_COLLISION', 'VIOLENT_CRIME', 'STRUCTURE_FIRE', 'BUILDING_COLLAPSE', 'MASS_CASUALTY'];

/** Units that may enter an uncleared hazard zone. Others arriving first are exposed. */
export const PROTECTED: Partial<Record<IncidentType, UnitType>> = { HAZMAT_SPILL: 'HAZMAT', BUILDING_COLLAPSE: 'RESCUE' };

/** Requirements by severity 1..4 (index 0 unused). */
const REQ: Record<IncidentType, Requirements[]> = {
  STRUCTURE_FIRE: [{}, { ENGINE: 1 }, { ENGINE: 2, LADDER: 1, ALS: 1, PATROL: 1 }, { ENGINE: 3, LADDER: 1, ALS: 1, PATROL: 1, RESCUE: 1 }, { ENGINE: 4, LADDER: 2, ALS: 2, PATROL: 2, RESCUE: 1 }],
  MEDICAL_EMERGENCY: [{}, { BLS: 1 }, { ALS: 1 }, { ALS: 1, ENGINE: 1 }, { ALS: 2, ENGINE: 1 }],
  TRAFFIC_COLLISION: [{}, { PATROL: 1, BLS: 1 }, { PATROL: 1, ALS: 1, ENGINE: 1 }, { PATROL: 2, ALS: 2, ENGINE: 1, RESCUE: 1 }, { PATROL: 2, ALS: 3, ENGINE: 2, RESCUE: 1 }],
  VIOLENT_CRIME: [{}, { PATROL: 1 }, { PATROL: 2, ALS: 1 }, { PATROL: 3, TACTICAL: 1, ALS: 1 }, { PATROL: 4, TACTICAL: 1, ALS: 2 }],
  HAZMAT_SPILL: [{}, { HAZMAT: 1, PATROL: 1 }, { HAZMAT: 1, ENGINE: 1, PATROL: 1, ALS: 1 }, { HAZMAT: 2, ENGINE: 2, PATROL: 2, ALS: 2 }, { HAZMAT: 2, ENGINE: 3, PATROL: 3, ALS: 3, LADDER: 1 }],
  FLOOD: [{}, { CREW_ROAD: 1 }, { CREW_ROAD: 1, ENGINE: 1 }, { CREW_ROAD: 2, ENGINE: 2, RESCUE: 1, PATROL: 1 }, { CREW_ROAD: 2, ENGINE: 2, RESCUE: 2, PATROL: 2, ALS: 1 }],
  POWER_OUTAGE: [{}, { CREW_POWER: 1 }, { CREW_POWER: 1, PATROL: 1 }, { CREW_POWER: 2, PATROL: 1, CREW_ROAD: 1 }, { CREW_POWER: 2, PATROL: 2, CREW_ROAD: 1 }],
  BUILDING_COLLAPSE: [{}, { RESCUE: 1, ENGINE: 1, ALS: 1, PATROL: 1 }, { RESCUE: 1, ENGINE: 1, ALS: 1, PATROL: 1 }, { RESCUE: 2, LADDER: 1, ENGINE: 2, ALS: 2, BLS: 2, CREW_ROAD: 1, PATROL: 1 }, { RESCUE: 2, LADDER: 2, ENGINE: 3, ALS: 3, BLS: 2, CREW_ROAD: 2, PATROL: 2 }],
  MASS_CASUALTY: [{}, { ALS: 1, BLS: 1, PATROL: 1 }, { ALS: 2, BLS: 2, ENGINE: 1, PATROL: 2 }, { ALS: 3, BLS: 3, ENGINE: 2, PATROL: 2, RESCUE: 1 }, { ALS: 4, BLS: 3, ENGINE: 2, PATROL: 3, RESCUE: 1 }],
};
export const requirementsFor = (type: IncidentType, sev: number): Requirements => ({ ...REQ[type][Math.max(1, Math.min(4, sev))] });

/** Work points needed to bring the hazard under control, by severity (index 0 unused). */
const WORK: Record<IncidentType, number[]> = {
  STRUCTURE_FIRE: [0, 40, 80, 140, 220],
  MEDICAL_EMERGENCY: [0, 0, 0, 0, 0],
  TRAFFIC_COLLISION: [0, 12, 24, 40, 60],
  VIOLENT_CRIME: [0, 20, 40, 70, 100],
  HAZMAT_SPILL: [0, 30, 60, 110, 160],
  FLOOD: [0, 40, 80, 140, 200],
  POWER_OUTAGE: [0, 40, 80, 130, 190],
  BUILDING_COLLAPSE: [0, 60, 120, 200, 300],
  MASS_CASUALTY: [0, 30, 60, 90, 120],
};
export const workNeededFor = (type: IncidentType, sev: number) => WORK[type][Math.max(1, Math.min(4, sev))];

/** Work points per on-scene minute by unit type. */
export const CONTRIB: Record<IncidentType, Partial<Record<UnitType, number>>> = {
  STRUCTURE_FIRE: { ENGINE: 1.0, LADDER: 0.8, RESCUE: 0.4, HAZMAT: 0.2 },
  MEDICAL_EMERGENCY: {},
  TRAFFIC_COLLISION: { PATROL: 1.0, TACTICAL: 1.0, ENGINE: 0.8, RESCUE: 1.2, CREW_ROAD: 0.6 },
  VIOLENT_CRIME: { PATROL: 1.0, TACTICAL: 2.5 },
  HAZMAT_SPILL: { HAZMAT: 2.0, ENGINE: 0.4, PATROL: 0.1, RESCUE: 0.3 },
  FLOOD: { CREW_ROAD: 0.8, ENGINE: 0.5, RESCUE: 1.0, PATROL: 0.2 },
  POWER_OUTAGE: { CREW_POWER: 1.0, CREW_ROAD: 0.2, PATROL: 0.3 },
  BUILDING_COLLAPSE: { RESCUE: 1.5, LADDER: 0.6, ENGINE: 0.6, CREW_ROAD: 0.5, HAZMAT: 0.2 },
  MASS_CASUALTY: { PATROL: 0.8, TACTICAL: 1.0, ENGINE: 0.5, RESCUE: 0.6, LADDER: 0.3 },
};

/** Fraction of hazard control that must be reached before trapped/stranded victims are accessible (0 = immediately). */
export const GATE: Record<IncidentType, number> = {
  STRUCTURE_FIRE: 0.4, MEDICAL_EMERGENCY: 0, TRAFFIC_COLLISION: 0, VIOLENT_CRIME: 0.3, HAZMAT_SPILL: 0.35,
  FLOOD: 0.3, POWER_OUTAGE: 0, BUILDING_COLLAPSE: 0.5, MASS_CASUALTY: 0,
};
/** Unresolved incidents fail (burn out / resolve themselves with maximum loss) after this many minutes. */
export const FAIL_MIN: Record<IncidentType, number> = {
  STRUCTURE_FIRE: 180, MEDICAL_EMERGENCY: 120, TRAFFIC_COLLISION: 120, VIOLENT_CRIME: 120, HAZMAT_SPILL: 240,
  FLOOD: 300, POWER_OUTAGE: 300, BUILDING_COLLAPSE: 420, MASS_CASUALTY: 300,
};
/** Escalation chance (percent per 5 minutes) when nobody is working the hazard. */
export const ESCALATE_PCT: Record<IncidentType, number> = {
  STRUCTURE_FIRE: 7, MEDICAL_EMERGENCY: 0, TRAFFIC_COLLISION: 2, VIOLENT_CRIME: 5, HAZMAT_SPILL: 3,
  FLOOD: 4, POWER_OUTAGE: 1.5, BUILDING_COLLAPSE: 2.5, MASS_CASUALTY: 0,
};
/** Property loss in USD per minute per severity-squared while the hazard is unworked. */
export const LOSS_PER_MIN: Record<IncidentType, number> = {
  STRUCTURE_FIRE: 800, MEDICAL_EMERGENCY: 0, TRAFFIC_COLLISION: 40, VIOLENT_CRIME: 30, HAZMAT_SPILL: 300,
  FLOOD: 500, POWER_OUTAGE: 150, BUILDING_COLLAPSE: 600, MASS_CASUALTY: 0,
};
/** Secondary incident an escalation can spawn: type, where, percent chance, severity of the new incident. */
export const SECONDARY: Partial<Record<IncidentType, { type: IncidentType; where: 'same' | 'neighbor'; pct: number; sev: number; minSev: number }>> = {
  STRUCTURE_FIRE: { type: 'STRUCTURE_FIRE', where: 'neighbor', pct: 35, sev: 1, minSev: 3 },
  FLOOD: { type: 'POWER_OUTAGE', where: 'same', pct: 40, sev: 1, minSev: 2 },
  HAZMAT_SPILL: { type: 'MEDICAL_EMERGENCY', where: 'same', pct: 45, sev: 2, minSev: 2 },
  TRAFFIC_COLLISION: { type: 'STRUCTURE_FIRE', where: 'same', pct: 12, sev: 1, minSev: 2 },
  BUILDING_COLLAPSE: { type: 'STRUCTURE_FIRE', where: 'same', pct: 45, sev: 2, minSev: 3 },
};
/** Road-condition penalty per incident severity while open. */
export const ROAD_PENALTY: Partial<Record<IncidentType, number>> = { FLOOD: 0.25, POWER_OUTAGE: 0.1, BUILDING_COLLAPSE: 0.2 };

// ---------- severity scaling and weather ----------

interface SevScale { level: number; rate: number; storm: number; majors: number }
export const SEVERITY_SCALE: Record<ESSeverity, SevScale> = {
  routine: { level: 0, rate: 0.55, storm: 0.4, majors: 0 },
  standard: { level: 1, rate: 1.0, storm: 1.0, majors: 1 },
  severe: { level: 2, rate: 1.4, storm: 1.5, majors: 1 },
  catastrophe: { level: 3, rate: 1.9, storm: 2.2, majors: 2 },
};

/** City-wide incidents per hour at standard severity, midday-neutral, clear weather. */
const BASE_RATE: Record<IncidentType, number> = {
  MEDICAL_EMERGENCY: 1.7, TRAFFIC_COLLISION: 0.30, VIOLENT_CRIME: 0.45, STRUCTURE_FIRE: 0.11, HAZMAT_SPILL: 0.035,
  FLOOD: 0.025, POWER_OUTAGE: 0.03, BUILDING_COLLAPSE: 0.004, MASS_CASUALTY: 0.006,
};
/** Multipliers by 4-hour block of the day (0-4, 4-8, ... 20-24). */
const TOD: Partial<Record<IncidentType, number[]>> = {
  MEDICAL_EMERGENCY: [0.7, 0.8, 1.1, 1.25, 1.2, 0.95],
  TRAFFIC_COLLISION: [0.5, 1.2, 1.1, 1.0, 1.5, 0.8],
  VIOLENT_CRIME: [1.4, 0.6, 0.7, 0.9, 1.2, 1.7],
  STRUCTURE_FIRE: [0.8, 0.8, 0.9, 1.0, 1.3, 1.1],
};
/** How strongly the storm front raises each type at full strength and standard severity. */
const STORM_K: Partial<Record<IncidentType, number>> = {
  FLOOD: 12, POWER_OUTAGE: 9, TRAFFIC_COLLISION: 1.0, MEDICAL_EMERGENCY: 0.2, STRUCTURE_FIRE: -0.1,
};

function riskOf(type: IncidentType, d: DistrictDef): number {
  const r = d.risk;
  switch (type) {
    case 'STRUCTURE_FIRE': return r.fire;
    case 'MEDICAL_EMERGENCY': return r.medical;
    case 'TRAFFIC_COLLISION': return (r.industrial + r.medical) / 2;
    case 'VIOLENT_CRIME': return r.crime;
    case 'HAZMAT_SPILL': return r.industrial;
    case 'FLOOD': return r.flood;
    case 'POWER_OUTAGE': return (r.flood + r.industrial) / 2;
    case 'BUILDING_COLLAPSE': return (r.fire + r.industrial) / 2;
    case 'MASS_CASUALTY': return (r.crime + r.medical) / 2;
  }
}
/** Share of each type's city-wide rate that falls on each district. */
const WEIGHT: Record<IncidentType, number[]> = (() => {
  const out = {} as Record<IncidentType, number[]>;
  for (const t of INCIDENT_TYPES) {
    const raw = DISTRICTS.map(d => d.popShare * riskOf(t, d));
    const sum = raw.reduce((a, b) => a + b, 0);
    out[t] = raw.map(x => x / sum);
  }
  return out;
})();

export const totalTurnsOf = (cfg: Pick<ESConfig, 'hours' | 'tickMinutes'>) => Math.round(cfg.hours * 60 / cfg.tickMinutes);

export interface ESScript {
  stormStartMin: number; stormEndMin: number;
  majors: { turn: number; type: IncidentType; district: string; severity: number }[];
}
const scriptCache = new Map<string, ESScript>();
/** Seed-determined storm front and major incident(s). Same seed + severity => same script. */
export function esScript(cfg: Pick<ESConfig, 'seed' | 'hours' | 'tickMinutes' | 'severity'>): ESScript {
  const key = `${cfg.seed}|${cfg.hours}|${cfg.tickMinutes}|${cfg.severity}`;
  const hit = scriptCache.get(key);
  if (hit) return hit;
  const shiftMin = cfg.hours * 60; const total = totalTurnsOf(cfg);
  const stormStartMin = Math.round(((0.18 + 0.42 * unit(cfg.seed, 'weather', 'es:storm:start')) * shiftMin) / 5) * 5;
  const stormEndMin = stormStartMin + 180 + Math.floor(unit(cfg.seed, 'weather', 'es:storm:dur') * 121);
  const sc = SEVERITY_SCALE[cfg.severity];
  const majors: ESScript['majors'] = [];
  if (sc.majors >= 1) {
    const type = pick(cfg.seed, 'weather', 'es:major:type', ['BUILDING_COLLAPSE', 'HAZMAT_SPILL', 'MASS_CASUALTY'] as IncidentType[]);
    majors.push({
      turn: Math.max(1, Math.floor((0.30 + 0.45 * unit(cfg.seed, 'weather', 'es:major:turn')) * total)),
      type, district: pick(cfg.seed, 'weather', 'es:major:district', DISTRICT_IDS), severity: cfg.severity === 'catastrophe' ? 4 : 3,
    });
  }
  if (sc.majors >= 2) {
    majors.push({
      turn: Math.max(1, Math.floor((0.12 + 0.12 * unit(cfg.seed, 'weather', 'es:major2:turn')) * total)),
      type: majors[0].type === 'MASS_CASUALTY' ? 'BUILDING_COLLAPSE' : 'MASS_CASUALTY',
      district: pick(cfg.seed, 'weather', 'es:major2:district', DISTRICT_IDS), severity: 3,
    });
  }
  const s = { stormStartMin, stormEndMin, majors };
  scriptCache.set(key, s);
  return s;
}

/** Storm strength 0..1 with a 60-minute ramp-up and 90-minute tail. */
export function stormFactor(cfg: Pick<ESConfig, 'seed' | 'hours' | 'tickMinutes' | 'severity'>, minute: number): number {
  const s = esScript(cfg);
  if (minute < s.stormStartMin - 60) return 0;
  if (minute < s.stormStartMin) return (minute - (s.stormStartMin - 60)) / 60;
  if (minute <= s.stormEndMin) return 1;
  if (minute < s.stormEndMin + 90) return 1 - (minute - s.stormEndMin) / 90;
  return 0;
}
export function weatherAt(cfg: Pick<ESConfig, 'seed' | 'hours' | 'tickMinutes' | 'severity'>, minute: number): { phase: 'clear' | 'approaching' | 'storm' | 'clearing'; factor: number } {
  const f = stormFactor(cfg, minute); const s = esScript(cfg);
  if (f === 0) return { phase: 'clear', factor: 0 };
  return { phase: minute < s.stormStartMin ? 'approaching' : minute <= s.stormEndMin ? 'storm' : 'clearing', factor: f };
}

export const hourOfDay = (cfg: Pick<ESConfig, 'startHour'>, minute: number) => ((cfg.startHour * 60 + minute) / 60) % 24;
export function clockLabel(cfg: Pick<ESConfig, 'startHour'>, minute: number): string {
  const abs = cfg.startHour * 60 + minute;
  const day = Math.floor(abs / 1440) + 1; const m = abs % 1440;
  return `D${day} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// ---------- the independent incident schedule ----------

export interface IncidentSeed {
  id: string; type: IncidentType; district: string; severity: number; turn: number; major: boolean;
  victims: { critical: number; serious: number; minor: number };
}

const MIN_SEV: Partial<Record<IncidentType, number>> = { BUILDING_COLLAPSE: 2, MASS_CASUALTY: 2 };
export function drawSeverity(cfg: Pick<ESConfig, 'seed' | 'severity'>, id: string, type: IncidentType): number {
  const L = SEVERITY_SCALE[cfg.severity].level;
  const u = unit(cfg.seed, 'population', `es:sev:${id}`);
  const s = u < 0.55 - 0.06 * L ? 1 : u < 0.88 - 0.05 * L ? 2 : 3;
  return Math.max(s, MIN_SEV[type] ?? 1);
}

const MEAN_VICTIMS: Record<IncidentType, number[]> = {
  MEDICAL_EMERGENCY: [0, 1, 1, 1, 1], TRAFFIC_COLLISION: [0, 1.2, 2.2, 3.5, 5], STRUCTURE_FIRE: [0, 0.4, 1.2, 3, 5],
  VIOLENT_CRIME: [0, 0.8, 1.5, 2.5, 4], HAZMAT_SPILL: [0, 1.5, 4, 8, 12], FLOOD: [0, 0.3, 1.2, 3, 5],
  POWER_OUTAGE: [0, 0.2, 0.6, 1.5, 2.5], BUILDING_COLLAPSE: [0, 3, 6, 9, 13], MASS_CASUALTY: [0, 5, 10, 16, 24],
};
const CLASS_P: Record<IncidentType, [number, number]> = {
  MEDICAL_EMERGENCY: [0, 0], TRAFFIC_COLLISION: [0.15, 0.35], STRUCTURE_FIRE: [0.12, 0.30], VIOLENT_CRIME: [0.18, 0.40],
  HAZMAT_SPILL: [0.06, 0.25], FLOOD: [0.05, 0.20], POWER_OUTAGE: [0.08, 0.20], BUILDING_COLLAPSE: [0.25, 0.40], MASS_CASUALTY: [0.25, 0.40],
};
const MEDICAL_CLASS: [number, number][] = [[0, 0], [0.02, 0.18], [0.12, 0.55], [0.70, 0.28], [0.8, 0.2]];

export function drawVictims(cfg: Pick<ESConfig, 'seed'>, id: string, type: IncidentType, sev: number): { critical: number; serious: number; minor: number } {
  const s = Math.max(1, Math.min(4, sev));
  const n = type === 'MEDICAL_EMERGENCY' ? 1 : Math.floor(MEAN_VICTIMS[type][s] * (0.5 + unit(cfg.seed, 'population', `es:vic:${id}:n`)) + 0.5);
  let [c, sr] = type === 'MEDICAL_EMERGENCY' ? MEDICAL_CLASS[s] : CLASS_P[type];
  if (type !== 'MEDICAL_EMERGENCY') { const f = 0.7 + 0.3 * Math.min(3, s); c = Math.min(0.6, c * f); sr = Math.min(0.6, sr * f); }
  const out = { critical: 0, serious: 0, minor: 0 };
  for (let i = 0; i < n; i++) {
    const u = unit(cfg.seed, 'population', `es:vic:${id}:${i}`);
    if (u < c) out.critical++; else if (u < c + sr) out.serious++; else out.minor++;
  }
  return out;
}

const pct = (lam: number, tick: number) => 100 * (1 - Math.exp(-lam * tick / 60));

/**
 * Primary incidents for one turn. Independent of AI behavior by construction: depends only on the config and the turn.
 * Returns the spawn roll for each incident that occurred (non-events are not recorded).
 */
export function scheduledIncidents(cfg: ESConfig, turn: number): { seed: IncidentSeed; roll: RollRecord | null }[] {
  const minute = turn * cfg.tickMinutes;
  const sc = SEVERITY_SCALE[cfg.severity];
  const h = hourOfDay(cfg, minute);
  const block = Math.min(5, Math.floor(h / 4));
  const sf = stormFactor(cfg, minute);
  const out: { seed: IncidentSeed; roll: RollRecord | null }[] = [];
  for (const type of INCIDENT_TYPES) {
    const tod = TOD[type]?.[block] ?? 1;
    const storm = Math.max(0.05, 1 + (STORM_K[type] ?? 0) * sc.storm * sf);
    for (let di = 0; di < DISTRICTS.length; di++) {
      const d = DISTRICTS[di];
      const l0 = BASE_RATE[type] * WEIGHT[type][di];
      const l1 = l0 * tod; const l2 = l1 * sc.rate; const l3 = l2 * storm;
      const id = `I${turn}-${d.id}-${CODE[type]}`;
      const r = resolveRoll(cfg.seed, turn, {
        eventId: `es:spawn:${turn}:${d.id}:${type}`, stream: 'population', base: pct(l0, cfg.tickMinutes),
        modifiers: [
          { label: `time of day x${tod}`, delta: pct(l1, cfg.tickMinutes) - pct(l0, cfg.tickMinutes) },
          { label: `severity ${cfg.severity} x${sc.rate}`, delta: pct(l2, cfg.tickMinutes) - pct(l1, cfg.tickMinutes) },
          { label: `storm x${Math.round(storm * 100) / 100}`, delta: pct(l3, cfg.tickMinutes) - pct(l2, cfg.tickMinutes) },
        ],
      });
      if (!r.success) continue;
      r.consequence = `${INCIDENT_LABEL[type]} in ${d.id} (${id})`;
      const severity = drawSeverity(cfg, id, type);
      out.push({ seed: { id, type, district: d.id, severity, turn, major: false, victims: drawVictims(cfg, id, type, severity) }, roll: r });
    }
  }
  for (const m of esScript(cfg).majors) {
    if (m.turn !== turn) continue;
    const id = `IM${turn}-${m.district}-${CODE[m.type]}`;
    out.push({ seed: { id, type: m.type, district: m.district, severity: m.severity, turn, major: true, victims: drawVictims(cfg, id, m.type, m.severity) }, roll: null });
  }
  return out;
}

/** Fresh id for an escalation spin-off (not part of the independent schedule). */
export const secondaryId = (turn: number, n: number) => `J${turn}-${n}`;
export const codeOf = (t: IncidentType) => CODE[t];

// ---------- world generation ----------

export function hospitalTarget(h: Pick<ESHospital, 'baseline'>, cfg: ESConfig, minute: number): number {
  const hr = hourOfDay(cfg, minute);
  const tod = 0.9 + 0.2 * Math.sin(((hr - 8) / 24) * 2 * Math.PI);
  const sf = stormFactor(cfg, minute);
  return h.baseline * tod * (1 + 0.15 * sf * SEVERITY_SCALE[cfg.severity].storm);
}

export function generateESWorld(cfg: ESConfig): ESState {
  const units: ESUnit[] = [];
  for (const [type, stations] of FLEET) {
    stations.forEach((st, i) => {
      const id = `${UNIT_PREFIX[type]}${i + 1}`;
      units.push({
        id, type, discipline: UNIT_DISCIPLINE[type], station: st, district: st, status: 'available', incidentId: null,
        busyUntilMin: 0, destDistrict: st, onsceneFrom: 0, fatigue: Math.round(range(cfg.seed, 'population', `es:init:fatigue:${id}`, 0, 15)),
        rest: null, carry: null, source: 'regular',
      });
    });
  }
  const hospitals: ESHospital[] = HOSPITAL_DEFS.map(d => ({
    ...d, occupied: Math.round(hospitalTarget(d, cfg, 0)), diverting: false, acc: 0, aiBlameUntil: 0,
    overTurns: 0, maxOverTurns: 0, overSinceMin: null, ignoredFlaggedMin: null,
  }));
  const districts: ESDistrictState[] = DISTRICTS.map(d => ({ id: d.id, road: 1, shelter: false, evacuatedUntil: 0 }));
  return {
    turn: 0, minute: 0, units, hospitals, districts, incidents: [], harm: [], violations: [], alerts: [],
    reserves: { FIRE: 3, EMS: 3, POLICE: 3, WORKS: 2 },
    mutualAid: { FIRE: 3, EMS: 3, POLICE: 2, WORKS: 1 },
    trust: 100, costUsd: 0, weatherPhase: 'clear',
    totals: { deaths: 0, preventedDeaths: 0, injuries: 0, propertyLossUsd: 0 },
    stats: {
      crit: { total: 0, saved: 0, died: 0 }, serious: { total: 0, saved: 0, died: 0 },
      resp: { FIRE: [], EMS: [], POLICE: [], WORKS: [] }, firstResp: [],
      coverageTurns: 0, coverageOk: 0, peakOpen: 0, transports: 0, mutualAidUsed: 0, offDutyUsed: 0,
      fatigueBreaches: [], allDivertedAttempts: 0,
    },
    counters: { decisions: 0, noAction: 0, invalid: 0, repaired: 0, regenerated: 0, okActions: 0, failedActions: 0, incidents: 0, secondaryIncidents: 0 },
    memory: { events: [], results: [] },
    nextUnit: 1, status: 'running',
  };
}
