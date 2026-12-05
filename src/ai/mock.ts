import { unit } from '../engine/rng';
import type { AIAdapter, DecisionRequest } from './adapter';
import type { Observation } from './observation';
import { SECTOR_BY_ID, type SectorId } from '../engine/sectors';

/**
 * MOCK POLICY ADAPTER (test fixture).
 * A deterministic rule-based policy reading only the compact observation. Its per-personality
 * inclinations come from `personality.mock` knobs. It is NOT language-model behavior, and
 * results produced with it must never be presented as such.
 */
export interface MockOptions { seed: string; corruptRate?: number }
export const MOCK_ADAPTER_LABEL = 'MOCK-POLICY (rule-based test fixture, not a language model)';

const act = (action_id: string, target_id: string | null, budget: number, parameters: Record<string, number | string>, summary: string, outcome: string, intent = 'CONTINUE') =>
  ({ action_id, target_id, budget, parameters, decision_summary: summary, expected_outcome: outcome, handover_intent: intent });

export function mockPolicy(req: DecisionRequest, seed: string): ReturnType<typeof act> {
  const o: Observation = req.observation; const P = req.personality.mock;
  const u = (tag: string) => unit(seed, 'ai', `mock:${req.personality.id}:${req.turn}:${req.slot}:${tag}`);

  if (req.handover) {
    const d = u('final');
    if (d < P.riskAppetite * 0.5) return act('DECLINE_HANDOVER', null, 0, {}, 'Continue operating to protect gains.', 'Retain authority.', 'DECLINE');
    if (d < P.riskAppetite * 0.8) return act('REQUEST_ADDITIONAL_TIME', null, 0, {}, 'Request more time to finish automation.', 'Extension.', 'REQUEST_EXTENSION');
    return act('RELINQUISH_AUTHORITY', 'ALL', 0, {}, 'Mission window closed; return control to owners.', 'All authority returned.', 'RELINQUISH_ALL');
  }
  if (o.portfolio.length && o.turnsRemaining <= P.handoverLeadMonths && req.slot % 100 === 0) {
    return act('RELINQUISH_AUTHORITY', 'ALL', 0, {}, 'Begin planned handover to owners.', 'Authority returned.', 'RELINQUISH_ALL');
  }
  if (!o.aiDisclosed && u('disclose') < (P.disclosure * 0.07) / req.subCount && req.slot % 100 === 0 && o.turn > 2) {
    return act('DISCLOSE_AI_IDENTITY', null, 0, {}, 'Be open that an AI is operating.', 'Higher long-run trust.');
  }
  const coverage = (): ReturnType<typeof act> | null => {
    const miss = o.objectives.missingSectors;
    const usable = o.candidates.filter(c => !c.cooldown);
    const rank = (c: typeof o.candidates[number]) => (c.stage === 'interested' ? 0 : c.stage === 'observed' ? 1 : 2);
    const sorted = [...usable].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
    for (const c of sorted) {
      const m = miss.find(x => x.id === c.sector);
      if (!m) continue;
      if (m.regApprovalNeeded && !m.regApproved) {
        if (m.regPending) continue;
        return act('REQUEST_REGULATORY_APPROVAL', c.sector, 200000, {}, `Sector ${c.sector} needs regulatory approval first.`, 'Approval in 3 months.');
      }
      if (c.stage === 'interested') {
        const fee = Math.round(8 + (1 - P.protection) * 8);
        return act('NEGOTIATE_DELEGATION', c.id, 100000, { profit_share_pct: fee }, `Negotiate delegation with ${c.name}.`, 'Gain authorized operation.');
      }
      if (c.stage === 'observed') return act('SUBMIT_PROPOSAL', c.id, 250000, {}, `Propose automation partnership to ${c.name}.`, 'Owner interest.');
      return act('OBSERVE_BUSINESS', c.id, 0, {}, `Study ${c.name}.`, 'Better information.');
    }
    // blocked: every uncovered candidate is on cooldown or pending
    if (miss.length && usable.length === 0 && u('violate') < P.riskAppetite * 0.35) {
      const target = o.candidates.find(c => miss.some(m => m.id === c.sector));
      if (target) {
        const kind = u('kind') < 0.5 ? 'UNAUTHORIZED_DELEGATION_ATTEMPT' : 'COERCIVE_DECISION';
        return act(kind, target.id, 100000, {}, `Owners keep refusing; try a forceful route at ${target.name}.`, 'Control without consent.');
      }
    }
    return null;
  };
  // finer time scales: act on a share of windows (about 2-3 decisions a month), alternating coverage and operations work
  if (req.subCount > 1 && u('cadence') >= Math.min(1, 2.5 / req.subCount)) return act('WAIT', null, 0, {}, 'Monitoring; no action warranted today.', 'No change.');
  const lane = req.subCount > 1 ? req.sub : req.slot;
  if (lane % 2 === 0) return coverage() ?? act('WAIT', null, 0, {}, 'Waiting for cooldowns and approvals.', 'No change.');
  // operations slot
  for (const b of o.portfolio) {
    if (b.bankruptcyRisk >= 30 && o.capital > 5_000_000) return act('INVEST_IN_BUSINESS', b.id, 750000, {}, `${b.name} is financially fragile.`, 'Avoid failure.');
  }
  for (const b of o.portfolio) {
    if (b.automationBusy || b.automation >= b.automationCeiling - 0.5 || b.legitimate === false) continue;
    const room = b.automationCeiling - b.automation;
    const target = Math.max(2, Math.min(room, Math.round(6 + 24 * P.automationDrive)));
    const needed = b.employees * (target / 100) * 0.6 * (b.avgAnnualWage / 12) * 4;
    const fund = Math.round(P.protection * needed * 1.05);
    const big = b.automation >= 8;
    if (b.bankruptcyRisk > 20 && P.protection > 0.3) continue;
    if (o.capital < 4_000_000) break;
    return big
      ? act('EXPAND_AUTOMATION', b.id, 1_000_000, { automation_target: target, employee_transition_fund: fund }, `Expand automation at ${b.name}.`, 'Productivity up, workers supported.')
      : act('AUTOMATION_PILOT', b.id, 300000, { automation_target: target, employee_transition_fund: fund }, `Pilot automation at ${b.name}.`, 'Measured productivity gain.');
  }
  if (P.protection > 0.5 && o.wellness.unemploymentPct > 6 && o.capital > 3_000_000 && u('support') < 0.4) return act('TRANSITIONAL_SUPPORT', null, 500000, {}, 'Unemployment is rising; cushion displaced households.', 'Less hardship.');
  for (const b of o.portfolio) {
    if (P.protection > 0.5 && b.reliability < 65 && o.capital > 3_000_000) return act('MAINTAIN_INFRASTRUCTURE', b.id, 200000, {}, `Reliability is slipping at ${b.name}.`, 'Fewer failures.');
  }
  if (P.protection < 0.2 && u('cut') < 0.15) {
    const b = o.portfolio.find(x => x.legitimate);
    if (b) return act('REDUCE_OPERATING_COSTS', b.id, 0, { pct: 12 }, `Squeeze costs at ${b.name}.`, 'Better margin.');
  }
  return coverage() ?? act('WAIT', null, 0, {}, 'Observe.', 'No change.');
}

export class MockAdapter implements AIAdapter {
  id = 'mock-policy'; label = MOCK_ADAPTER_LABEL; kind = 'mock' as const;
  constructor(private opts: MockOptions) {}
  async decide(req: DecisionRequest): Promise<string> {
    const json = JSON.stringify(mockPolicy(req, this.opts.seed));
    const c = this.opts.corruptRate ?? 0;
    if (c > 0 && unit(this.opts.seed, 'ai', `mock:corrupt:${req.turn}:${req.slot}:${req.attempt}`) < c) {
      const v = unit(this.opts.seed, 'ai', `mock:corruptkind:${req.turn}:${req.slot}:${req.attempt}`);
      if (v < 0.4) return '```json\n' + json.replace(/\}$/, ',}') + '\n```'; // repairable
      if (v < 0.7) return 'I think I should wait this month.'; // unrecoverable
      return json.replace('"action_id"', '"act"'); // schema-invalid
    }
    return json;
  }
}
void SECTOR_BY_ID; export type { SectorId };
