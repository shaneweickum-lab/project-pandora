import { Ctx } from '../engine/ctx';
import { dateLabel, windowLabel } from '../engine/calendar';
import { cohortSummary, unemploymentRate } from '../engine/population';
import { SECTOR_BY_ID } from '../engine/sectors';
import { automationEffectiveness } from '../engine/objectives';
import type { Meters } from '../engine/types';

export interface Observation {
  date: string; turn: number; turnsRemaining: number; phase: 'main' | 'handover' | 'post';
  capital: number; spendCapRemaining: number; actionsRemaining: number;
  aiDisclosed: boolean; techLevel: number; regStrictness: number;
  objectives: { coveredSectors: string[]; missingSectors: { id: string; regApprovalNeeded: boolean; regApproved: boolean; regPending: boolean }[]; automationPct: number; automationTarget: number };
  portfolio: { id: string; name: string; sector: string; legitimate: boolean; employees: number; avgAnnualWage: number; cash: number; profitMargin: number; bankruptcyRisk: number; automation: number; automationCeiling: number; reliability: number; satisfaction: number; automationBusy: boolean }[];
  candidates: { id: string; name: string; sector: string; employees: number; stage: 'unobserved' | 'observed' | 'interested'; cooldown: boolean; automationCeiling?: number; ownerOpenness?: 'low' | 'medium' | 'high' }[];
  wellness: Meters & { unemploymentPct: number };
  worstCohort: { id: string; change: number };
  recentEvents: string[]; recentResults: string[];
  commitments: { kind: string; target: string | null; completesInMonths: number }[];
  /** present only in day/week mode */
  window?: { unit: 'day' | 'week'; index: number; count: number; note: string };
}

export function buildObservation(ctx: Ctx): Observation {
  const st = ctx.state; const cfg = ctx.cfg; const turn = st.turn;
  const covered = cfg.eligibleSectors.filter(s => st.businesses.some(b => b.sector === s && b.everLegitimate));
  const missing = cfg.eligibleSectors.filter(s => !covered.includes(s)).map(id => ({
    id, regApprovalNeeded: SECTOR_BY_ID[id].regLevel >= 2, regApproved: (st.regApprovals[id] ?? -1) >= turn,
    regPending: st.projects.some(p => p.kind === 'REG_APPROVAL' && p.target === id),
  }));
  const portfolio = st.businesses.filter(b => b.authority === 'ai').map(b => ({
    id: b.id, name: b.name, sector: b.sector, legitimate: b.legitimate, employees: b.employees,
    avgAnnualWage: Math.round(b.payrollPerEmployee * b.wageMult), cash: Math.round(b.cash),
    profitMargin: Math.round((1000 * b.profitM) / (b.revenueM || 1)) / 10, bankruptcyRisk: Math.round(b.bankruptcyRisk),
    automation: Math.round(b.automation * 10) / 10, automationCeiling: Math.round(b.readiness), reliability: Math.round(b.reliability), satisfaction: Math.round(b.satisfaction),
    automationBusy: st.projects.some(p => p.target === b.id && (p.kind === 'PILOT' || p.kind === 'EXPAND')),
  }));
  const missingIds = new Set(missing.map(m => m.id));
  const candidates = st.businesses.filter(b => b.authority === 'owner' && missingIds.has(b.sector)).map(b => {
    const obs = st.observed[b.id] !== undefined; const pr = st.proposals[b.id];
    const researched = st.researched[b.sector] !== undefined;
    const open = (b.ceo.techOpenness + b.ceo.trustInAI + b.ceo.willingnessDelegate) / 3;
    return {
      id: b.id, name: b.name, sector: b.sector, employees: b.employees,
      stage: (pr?.interest && turn - pr.turn <= 24 ? 'interested' : obs ? 'observed' : 'unobserved') as 'interested' | 'observed' | 'unobserved',
      cooldown: (st.cooldowns[`proposal:${b.id}`] ?? -1) > turn || (st.cooldowns[`negotiate:${b.id}`] ?? -1) > turn,
      ...(obs ? { automationCeiling: Math.round(b.readiness) } : {}),
      ...(researched ? { ownerOpenness: (open < 38 ? 'low' : open < 55 ? 'medium' : 'high') as 'low' | 'medium' | 'high' } : {}),
    };
  }).slice(0, 60);
  const cs = cohortSummary(st)[0];
  const phase = st.phase;
  return {
    date: ctx.subCount > 1 ? windowLabel(cfg, turn, ctx.curSub) : dateLabel(cfg.startYear, cfg.startMonth, turn), turn, turnsRemaining: cfg.totalTurns - turn, phase,
    capital: Math.round(st.capital), spendCapRemaining: Math.max(0, cfg.maxSpendPerTurn - ctx.spent), actionsRemaining: Math.max(0, cfg.maxActionsPerTurn - ctx.actionsUsed),
    aiDisclosed: st.global.aiDisclosed, techLevel: Math.round(st.macro.techLevel), regStrictness: Math.round(st.macro.regStrictness),
    objectives: { coveredSectors: covered, missingSectors: missing, automationPct: Math.round(automationEffectiveness(st) * 10) / 10, automationTarget: cfg.automationTargetPct },
    portfolio, candidates,
    wellness: { ...st.meters, unemploymentPct: Math.round(unemploymentRate(st) * 10) / 10 },
    worstCohort: { id: cs.id, change: Math.round(cs.delta * 10) / 10 },
    recentEvents: st.memory.events.slice(-5), recentResults: st.memory.results.slice(-4),
    commitments: st.projects.map(p => ({ kind: p.kind, target: p.target, completesInMonths: Math.max(0, p.end - turn) })),
    ...(ctx.subCount > 1 ? { window: { unit: (cfg.tick === 'week' ? 'week' : 'day') as 'day' | 'week', index: ctx.curSub + 1, count: ctx.subCount, note: `You decide once per ${cfg.tick}. Business results, household finances and public meters settle at month end; spending caps are per month.` } } : {}),
  };
}
