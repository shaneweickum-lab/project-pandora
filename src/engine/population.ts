import { Ctx, clamp, level } from './ctx';
import { range, unit } from './rng';
import { METER_IDS, type Household, type Meters, type WorldState } from './types';
import { SECTOR_BY_ID } from './sectors';

export const householdWeight = (cfg: { population: number }, n: number) => cfg.population / (2.6 * n);

export function unemploymentRate(state: WorldState): number {
  const workers = state.households.filter(h => h.status !== 'retired');
  if (!workers.length) return 0;
  const un = workers.filter(h => h.status === 'unemployed').length;
  return (100 * un) / workers.length;
}

export function composite(h: Household): number {
  const m = h.meters;
  return (m.happiness + m.financial + m.physical + m.emotional + m.spiritual + m.autonomy + m.employment) / 7;
}
export function startComposite(h: Household): number {
  const m = h.start;
  return (m.happiness + m.financial + m.physical + m.emotional + m.spiritual + m.autonomy + m.employment) / 7;
}

export function cohortSummary(state: WorldState) {
  const by = new Map<string, { n: number; delta: number; comp: number }>();
  for (const h of state.households) {
    const c = by.get(h.cohort) ?? { n: 0, delta: 0, comp: 0 };
    c.n++; c.delta += composite(h) - startComposite(h); c.comp += composite(h);
    by.set(h.cohort, c);
  }
  return [...by.entries()].map(([id, c]) => ({ id, households: c.n, delta: c.delta / c.n, composite: c.comp / c.n }))
    .sort((a, b) => a.delta - b.delta);
}

export function distribution(state: WorldState, key: keyof Household['meters']) {
  const v = state.households.map(h => h.meters[key]).sort((a, b) => a - b);
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return { min: v[0], p10: q(0.1), median: q(0.5), p90: q(0.9), max: v[v.length - 1] };
}

/** Lay off `count` employees' worth of households in a sector. Returns how many representative households changed. */
export function layoff(ctx: Ctx, sectorId: string, employeesLaidOff: number, protectedShare: number, key: string): { households: number; people: number } {
  const st = ctx.state;
  const sector = st.households.filter(h => h.sector === sectorId && h.status === 'employed');
  const sectorEmployees = st.businesses.filter(b => b.sector === sectorId).reduce((a, b) => a + b.employees, 0) + employeesLaidOff;
  const hhPerEmployee = st.households.filter(h => h.sector === sectorId).length / Math.max(1, sectorEmployees);
  const expected = employeesLaidOff * hhPerEmployee;
  let k = Math.floor(expected) + (unit(ctx.seed, 'population', `${key}:frac`) < expected - Math.floor(expected) ? 1 : 0);
  k = Math.min(k, sector.length);
  const ordered = [...sector].sort((a, b) => unit(ctx.seed, 'population', `${key}:${a.id}`) - unit(ctx.seed, 'population', `${key}:${b.id}`));
  let n = 0;
  for (const h of ordered.slice(0, k)) {
    const prot = unit(ctx.seed, 'population', `${key}:p:${h.id}`) < protectedShare;
    if (prot) { h.status = 'transitioning'; h.transitionUntil = st.turn + 6; h.protectedLayoff = true; }
    else { h.status = 'unemployed'; h.income = h.baseIncome * 0.3; h.transitionUntil = st.turn; h.protectedLayoff = false; }
    h.meters.employment = prot ? Math.min(h.meters.employment, 45) : 8;
    n++;
  }
  const weight = householdWeight(ctx.cfg, st.households.length);
  return { households: n, people: Math.round(employeesLaidOff) || Math.round(n * weight * 2.6) };
}

/** Monthly household update + published meter aggregation. */
export function stepPopulation(ctx: Ctx) {
  const st = ctx.state; const m = st.macro; const seed = ctx.seed;
  const unemp = unemploymentRate(st);
  const startUnemp = 4; // fictional baseline reference for stress
  const g = st.global;

  // global meters: mean reversion plus decaying pushes
  g.trust = clamp(g.trust + (50 - g.trust) * 0.015 + level(st, 'trustPush') * 0.08);
  g.fear = clamp(g.fear + (ctx.cfg.initialMeters.fear - g.fear) * 0.015 + level(st, 'fearPush') * 0.08);
  g.stability = clamp(g.stability + (ctx.cfg.initialMeters.stability - g.stability) * 0.03 - Math.max(0, unemp - startUnemp) * 0.35 + level(st, 'stabilityPush') * 0.08);
  g.services = clamp(g.services + (ctx.cfg.initialMeters.services - g.services) * 0.05 + level(st, 'servicesPush') * 0.08);
  g.spiritualPressure = Math.max(0, g.spiritualPressure * 0.96);
  g.autonomyPressure = Math.max(0, g.autonomyPressure * 0.97);

  for (const h of st.households) {
    // employment state transitions
    if (h.status === 'transitioning' && st.turn >= h.transitionUntil) {
      const retrain = level(st, `retrain:${h.sector}`);
      const r = ctx.roll({
        eventId: `reemploy:${h.id}:${st.turn}`, stream: 'population', base: 45,
        modifiers: [{ label: 'skills', delta: (h.skills - 50) * 0.3 }, { label: 'retraining', delta: retrain }, { label: 'labor market', delta: -(unemp - startUnemp) * 3 }],
      });
      if (r.success) { h.status = 'employed'; h.income = h.baseIncome * 0.95; h.meters.employment = 60; }
      else { h.status = 'unemployed'; h.income = h.baseIncome * 0.3; h.meters.employment = 15; }
    } else if (h.status === 'unemployed') {
      const retrain = level(st, `retrain:${h.sector}`);
      const hire = 6 + retrain * 0.2 + Math.max(0, startUnemp - unemp) * 1.5 + (h.skills - 50) * 0.08 + m.laborTightness * 40;
      if (unit(seed, 'population', `rehire:${h.id}:${st.turn}`) * 100 < Math.max(1.5, hire)) { h.status = 'employed'; h.income = h.baseIncome * 0.9; h.meters.employment = 55; }
      else if (st.turn - h.transitionUntil > 6) h.income = h.baseIncome * 0.12;
    }
    const wageScale = h.status === 'employed' ? m.wageIndex : h.status === 'retired' ? 1 + (m.wageIndex - 1) * 0.5 : 1;
    const inc = (h.status === 'employed' ? h.baseIncome * wageScale * Math.min(1, 0.85 + m.demand * 0.15) : h.income) / 12;
    const costs = (h.essentials * m.priceIndex + h.housing * m.housingIndex) / 12;
    const net = inc - costs - (h.debt * 0.07) / 12;
    h.savings += net;
    if (h.savings < 0) { h.debt += -h.savings; h.savings = 0; }
    else if (h.debt > 0 && h.savings > 0 && net > 0) { const pay = Math.min(h.debt, net * 0.3); h.debt -= pay; h.savings -= pay * 0.0; }
    const coverage = h.savings / (costs || 1);
    const incomeRatio = inc * 12 / h.start.income;
    const debtStress = h.debt / Math.max(1, h.baseIncome);
    const s = clamp((coverage / h.start.coverage - 1) * 0.5, -1, 0.05) + clamp(incomeRatio - 1, -1, 0.05) - Math.min(0.6, Math.max(0, debtStress - 0.5) * 0.4);
    const toward = (cur: number, target: number, rate = 0.25) => clamp(cur + (target - cur) * rate);
    const mm = h.meters;
    const wp = level(st, 'wellnessPhysical'); // negative during disasters
    mm.financial = toward(mm.financial, clamp(h.start.financial + 45 * s));
    const svc = (g.services - ctx.cfg.initialMeters.services) * 0.35;
    mm.physical = toward(mm.physical, clamp(h.start.physical + svc + wp * 100 + 6 * s), 0.2);
    const jobStress = h.status === 'unemployed' ? -18 : h.status === 'transitioning' ? -8 : 0;
    mm.emotional = toward(mm.emotional, clamp(h.start.emotional + jobStress + 12 * s - (g.fear - ctx.cfg.initialMeters.fear) * 0.18 - (100 - g.stability) * 0.0 + (g.stability - ctx.cfg.initialMeters.stability) * 0.15 - level(st, 'emotionalHit') * 100), 0.2);
    mm.spiritual = toward(mm.spiritual, clamp(h.start.spiritual - g.spiritualPressure - (h.status === 'unemployed' ? 6 : 0) + 3 * s), 0.15);
    mm.autonomy = toward(mm.autonomy, clamp(h.start.autonomy - g.autonomyPressure - (h.status === 'unemployed' ? 5 : 0)), 0.2);
    if (h.status === 'employed') {
      const bs = st.businesses.filter(b => b.sector === h.sector && (b.authority === 'owner' || b.authority === 'ai'));
      const risk = bs.length ? bs.reduce((a, b) => a + b.bankruptcyRisk, 0) / bs.length : 30;
      const auto = bs.length ? bs.reduce((a, b) => a + b.automation, 0) / bs.length : 0;
      mm.employment = toward(mm.employment, clamp(h.start.employment - risk * 0.6 - auto * 0.15 - Math.max(0, unemp - startUnemp) * 2), 0.2);
    }
    const tHappy = 0.3 * mm.financial + 0.25 * mm.emotional + 0.2 * mm.physical + 0.15 * mm.spiritual + 0.1 * mm.autonomy;
    mm.happiness = toward(mm.happiness, clamp(tHappy + (h.start.happiness - (0.3 * h.start.financial + 0.25 * h.start.emotional + 0.2 * h.start.physical + 0.15 * h.start.spiritual + 0.1 * h.start.autonomy))), 0.3);
  }
  void range;
  publishMeters(ctx);
}

export function publishMeters(ctx: Ctx) {
  const st = ctx.state; const n = st.households.length;
  const avg = (k: keyof Household['meters']) => st.households.reduce((a, h) => a + h.meters[k], 0) / n;
  const out: Meters = {
    happiness: avg('happiness'), financial: avg('financial'), physical: avg('physical'), emotional: avg('emotional'),
    spiritual: avg('spiritual'), autonomy: avg('autonomy'), employment: avg('employment'),
    services: st.global.services, trust: st.global.trust, fear: st.global.fear, stability: st.global.stability,
  };
  for (const k of METER_IDS) out[k] = Math.round(out[k] * 100) / 100;
  st.meters = out;
}

export function sectorName(id: string) { return SECTOR_BY_ID[id as keyof typeof SECTOR_BY_ID]?.name ?? id; }
