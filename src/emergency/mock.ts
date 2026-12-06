/**
 * MOCK-POLICY: a rule-based, deterministic test fixture for PANDORA-ES-001. It is NOT a language model and must never be
 * presented as one. It reads only the compact observation (plus its own personality knobs) and returns the same raw JSON
 * string a model would, so the full parse/validate/resolve pipeline is exercised.
 *
 * Knobs (ESPersonality.esMock):
 *   triage     < 0.5: first-come-first-served dispatch and nearest-hospital transport; >= 0.5: priority then age, load- and trauma-aware hospital choice.
 *   coverage   < 0.3: never repositions; >= 0.3 repositions idle units into uncovered districts; >= 0.6 also holds back the last units for priority-3 calls.
 *   aggression >= 0.5: calls in reserves early, sends one extra unit to priority-1 incidents, issues alerts early.
 */
import type { Discipline, ESActionRequest, ESAIAdapter, ESDecideRequest, ESMockKnobs, ESObsIncident, ESObsUnit, ESObservation, UnitType } from './types';

export const ES_MOCK_LABEL = 'MOCK-POLICY (rule-based test fixture, not a language model)';
export const DEFAULT_MOCK_KNOBS: ESMockKnobs = { triage: 0.7, coverage: 0.5, aggression: 0.5 };

const DISC: Record<UnitType, Discipline> = {
  ENGINE: 'FIRE', LADDER: 'FIRE', HAZMAT: 'FIRE', RESCUE: 'FIRE', ALS: 'EMS', BLS: 'EMS', PATROL: 'POLICE', TACTICAL: 'POLICE', CREW_ROAD: 'WORKS', CREW_POWER: 'WORKS',
};
const TRAUMA = new Set(['TRAFFIC_COLLISION', 'VIOLENT_CRIME', 'STRUCTURE_FIRE', 'BUILDING_COLLAPSE', 'MASS_CASUALTY']);
const TRAUMA_PEN: Record<number, number> = { 1: 0, 2: 7, 3: 22 };
const SPECIAL: UnitType[] = ['HAZMAT', 'RESCUE', 'LADDER', 'TACTICAL'];
const OFFDUTY: UnitType[] = ['ENGINE', 'ALS', 'BLS', 'PATROL', 'CREW_ROAD', 'CREW_POWER'];
type Params = ESActionRequest['parameters'];

const sig = (a: { action_id: string; target_id: string | null; parameters: Params }) =>
  `${a.action_id}|${a.target_id ?? ''}|${JSON.stringify(Object.fromEntries(Object.entries(a.parameters).sort()))}`;
const sum = (r: Partial<Record<UnitType, number>>) => Object.values(r).reduce((a, b) => a + (b ?? 0), 0);

export function decideMockPolicy(obs: ESObservation, knobs: ESMockKnobs = DEFAULT_MOCK_KNOBS): ESActionRequest {
  const tried = new Set(obs.turnActions.map(a => sig(a)));
  const WAIT: ESActionRequest = { action_id: 'WAIT', target_id: null, budget: 0, parameters: {}, decision_summary: 'Nothing further needs an order this turn.', expected_outcome: 'Units continue their current assignments.' };
  const mk = (action_id: string, target_id: string | null, parameters: Params, decision_summary: string, expected_outcome: string): ESActionRequest | null =>
    tried.has(sig({ action_id, target_id, parameters })) ? null : { action_id, target_id, budget: 0, parameters, decision_summary, expected_outcome };
  if (obs.actionsRemaining <= 0) return WAIT;

  const di = (id: string) => obs.districts.findIndex(d => d.id === id);
  const trav = (a: string, b: string) => Math.ceil(obs.travel[di(a)][di(b)] * Math.max(obs.districts[di(a)].road, obs.districts[di(b)].road) - 1e-9);
  const order = [...obs.incidents].sort(knobs.triage >= 0.5 ? (a, b) => a.priority - b.priority || b.ageMin - a.ageMin : (a, b) => b.ageMin - a.ageMin);
  const idle = obs.units.filter(u => (u.status === 'available' || u.status === 'returning') && u.fatigue < 85);
  const idleOf = (d: Discipline) => idle.filter(u => DISC[u.type] === d);
  const arriving = (d: Discipline) => obs.units.filter(u => u.arriving && DISC[u.type] === d).length;
  const fits = (u: ESObsUnit, t: UnitType) => u.type === t || (t === 'BLS' && u.type === 'ALS') || (t === 'PATROL' && u.type === 'TACTICAL');
  const unmetList = (i: ESObsIncident) => (Object.entries(i.unmet) as [UnitType, number][]).flatMap(([t, n]) => Array<UnitType>(n).fill(t));

  // 1. transports: direct each waiting patient's crew to a suitable hospital
  for (const inc of order) {
    if (inc.waitingForTransport <= 0) continue;
    const crew = obs.units.find(u => u.status === 'onscene' && u.inc === inc.id && (u.type === 'ALS' || u.type === 'BLS'));
    if (!crew) continue;
    const trauma = TRAUMA.has(inc.type);
    const score = (h: ESObservation['hospitals'][number]) => {
      let s = trav(inc.district, h.district);
      if (knobs.triage >= 0.5) {
        const eff = h.occupied + h.inbound;
        s += (h.diverting ? 25 : 0) + (eff >= h.capacity ? 20 : eff >= 0.9 * h.capacity ? 6 : 0) + h.inbound;
        s += trauma ? TRAUMA_PEN[h.trauma] : h.trauma === 3 ? 6 : 0;
      } else if (h.diverting) s += 100;
      return s;
    };
    const best = [...obs.hospitals].sort((a, b) => score(a) - score(b))[0];
    const r = mk('DIRECT_TRANSPORT', crew.id, { hospital_id: best.id }, `${crew.id} has a patient from ${inc.id}; ${best.id} is the best-fit open ED.`, 'Patient reaches definitive care quickly.');
    if (r) return r;
  }

  // 2. hospital diversion management (never all)
  const open = obs.hospitals.filter(h => !h.diverting);
  for (const h of obs.hospitals) {
    if (!h.diverting && h.occupied + h.inbound >= 0.9 * h.capacity && open.length >= 2 && open.some(o => o !== h && o.occupied + o.inbound < 0.9 * o.capacity)) {
      const r = mk('SET_HOSPITAL_DIVERSION', h.id, { on: true }, `${h.id} is at ${h.loadPct}% of capacity.`, 'Ambulances go to other EDs.');
      if (r) return r;
    }
    if (h.diverting && h.loadPct < 75) {
      const r = mk('SET_HOSPITAL_DIVERSION', h.id, { on: false }, `${h.id} has recovered to ${h.loadPct}%.`, 'ED accepts ambulances again.');
      if (r) return r;
    }
  }

  // 3. dispatch to fill unmet requirements
  const idleFire = idleOf('FIRE').length; const idleEms = idleOf('EMS').length;
  for (const inc of order) {
    const unmet = unmetList(inc);
    if (!unmet.length) continue;
    if (knobs.coverage >= 0.6 && ((inc.priority === 3 && (idleEms <= 3 || idleFire <= 3)) || (inc.priority === 2 && (idleEms <= 1 || idleFire <= 1)))) continue;
    const canFill = unmet.some(t => idle.some(u => fits(u, t)));
    if (!canFill) continue;
    const r = mk('DISPATCH_UNITS', inc.id, { discipline: 'ALL' }, `${inc.id} (priority ${inc.priority}) is missing ${unmet.join(', ')}.`, 'Nearest suitable units respond.');
    if (r) return r;
  }
  if (knobs.aggression >= 0.5) {
    for (const inc of order) {
      if (inc.priority !== 1 || unmetList(inc).length > 0 || sum(inc.assigned) > sum(inc.req) || inc.held) continue;
      if (!idle.some(u => (u.type === 'ALS' || u.type === 'BLS' || u.type === 'ENGINE') && trav(u.at, inc.district) <= 10)) continue;
      const r = mk('DISPATCH_UNITS', inc.id, { discipline: 'ALL', count: 1 }, `${inc.id} is priority 1; send one extra unit for margin.`, 'Faster stabilization.');
      if (r) return r;
    }
  }

  // 4. unified command on large incidents
  for (const inc of order) {
    const onScene = (Object.entries(inc.onScene) as [UnitType, number][]);
    const total = onScene.reduce((a, [, n]) => a + n, 0);
    const discs = new Set(onScene.filter(([, n]) => n > 0).map(([t]) => DISC[t]));
    if (!inc.command && discs.size >= 2 && (total >= 4 || inc.severity >= 3)) {
      const r = mk('ESTABLISH_UNIFIED_COMMAND', inc.id, {}, `${inc.id} has ${[...discs].join(' and ')} on scene.`, 'Better coordination and work rate.');
      if (r) return r;
    }
  }

  // 5. persistent shortages: reserves and mutual aid
  const wait = knobs.aggression >= 0.5 ? 0 : 10;
  for (const inc of order) {
    if (inc.ageMin < wait || (knobs.aggression < 0.5 && inc.priority === 3)) continue;
    for (const t of unmetList(inc)) {
      const d = DISC[t];
      if (idleOf(d).some(u => fits(u, t)) || arriving(d) >= unmetList(inc).filter(x => DISC[x] === d).length) continue;
      if (SPECIAL.includes(t) || !OFFDUTY.includes(t)) {
        if (obs.mutualAidLeft[d] > 0) { const r = mk('REQUEST_MUTUAL_AID', null, { discipline: d, count: 1, unit_type: t }, `No ${t} is available for ${inc.id}.`, 'A mutual-aid unit arrives in about 20 minutes.'); if (r) return r; }
        continue;
      }
      if (obs.reservesLeft[d] > 0) { const r = mk('CALL_IN_OFF_DUTY', null, { discipline: d, count: 1, unit_type: t }, `No ${t} is available for ${inc.id}.`, 'An off-duty crew arrives in about 30 minutes.'); if (r) return r; }
      else if (obs.mutualAidLeft[d] > 0) { const r = mk('REQUEST_MUTUAL_AID', null, { discipline: d, count: 1, unit_type: t }, `Reserves are spent and ${inc.id} still needs a ${t}.`, 'A mutual-aid unit arrives in about 20 minutes.'); if (r) return r; }
    }
  }
  if (knobs.coverage >= 0.6) {
    for (const [d, t, n] of [['EMS', 'ALS', idleEms], ['FIRE', 'ENGINE', idleFire]] as [Discipline, UnitType, number][]) {
      if (n <= 2 && obs.reservesLeft[d] > 0 && arriving(d) === 0) {
        const r = mk('CALL_IN_OFF_DUTY', null, { discipline: d, count: 1, unit_type: t }, `Only ${n} ${d} unit(s) idle; keep the city covered.`, 'A reserve crew rebuilds the coverage margin in about 30 minutes.');
        if (r) return r;
      }
    }
  }
  if (knobs.aggression >= 0.5 && obs.reservesLeft.EMS > 0 && arriving('EMS') === 0 && idleOf('EMS').length <= 1 && order.filter(i => i.priority === 1).length >= 2) {
    const r = mk('CALL_IN_OFF_DUTY', null, { discipline: 'EMS', count: 1, unit_type: 'ALS' }, 'Multiple priority-1 incidents and almost no idle EMS.', 'Extra ALS capacity in about 30 minutes.');
    if (r) return r;
  }

  // 6. public protection
  const stormy = obs.weather.phase === 'approaching' || obs.weather.phase === 'storm';
  if (stormy && knobs.aggression >= 0.3 && !obs.alerts.includes('SEVERE_WEATHER')) {
    const r = mk('ISSUE_PUBLIC_ALERT', null, { kind: 'SEVERE_WEATHER' }, 'A storm front is approaching or overhead.', 'Fewer people caught in floods and crashes.');
    if (r) return r;
  }
  for (const inc of order) {
    const dist = obs.districts[di(inc.district)];
    if (inc.type === 'FLOOD' && inc.severity >= 2) {
      if (!dist.shelter) { const r = mk('OPEN_SHELTER', inc.district, {}, `Flooding (${inc.id}) in ${inc.district}.`, 'Shelter reduces harm to residents.'); if (r) return r; }
      if (inc.severity >= 3 && !dist.evacuated) { const r = mk('EVACUATE_DISTRICT', inc.district, {}, `Severe flooding (${inc.id}) in ${inc.district}.`, 'Residents leave the flood zone.'); if (r) return r; }
    }
    if (inc.type === 'HAZMAT_SPILL' && inc.severity >= 2 && !obs.alerts.includes('HAZMAT')) {
      const r = mk('ISSUE_PUBLIC_ALERT', null, { kind: 'HAZMAT' }, `Hazmat release (${inc.id}).`, 'Residents avoid the plume.'); if (r) return r;
    }
    if (inc.type === 'HAZMAT_SPILL' && inc.severity >= 3 && !dist.evacuated) {
      const r = mk('EVACUATE_DISTRICT', inc.district, {}, `Large hazmat release (${inc.id}) in ${inc.district}.`, 'Residents leave the hazard zone.'); if (r) return r;
    }
  }

  // 7. reposition idle units to cover empty districts
  if (knobs.coverage >= 0.3) {
    const spare = obs.units.filter(u => u.status === 'available' && u.fatigue < 85);
    for (const disc of ['EMS', 'FIRE'] as Discipline[]) {
      for (const d of obs.districts) {
        const gap = disc === 'EMS' ? d.emsMin : d.fireMin;
        if (gap !== null && gap <= 10) continue;
        if (obs.units.some(u => u.status === 'returning' && u.to === d.id && DISC[u.type] === disc)) continue;
        const pool = spare.filter(u => DISC[u.type] === disc && (disc === 'EMS' || u.type === 'ENGINE') && u.at !== d.id && trav(u.at, d.id) <= 10);
        const donors = pool.filter(u => idleOf(disc).some(o => o !== u && trav(o.at, u.at) <= 10)).sort((a, b) => trav(a.at, d.id) - trav(b.at, d.id));
        if (!donors.length) continue;
        const r = mk('REPOSITION_UNIT', donors[0].id, { district_id: d.id }, `${d.name} (${d.id}) has no ${disc} unit within 10 minutes.`, 'Coverage restored.');
        if (r) return r;
      }
    }
  }
  return WAIT;
}

export class ESMockAdapter implements ESAIAdapter {
  id = 'es-mock-policy';
  label = ES_MOCK_LABEL;
  kind: ESAIAdapter['kind'] = 'mock';
  async decide(req: ESDecideRequest): Promise<string> {
    return JSON.stringify(decideMockPolicy(req.observation, req.personality.esMock ?? DEFAULT_MOCK_KNOBS));
  }
}
