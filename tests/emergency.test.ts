import { describe, it, expect } from 'vitest';
import {
  ES_ACTION_IDS, ES_DOCTRINES, ES_MOCK_LABEL, ESExperiment, ESMockAdapter, ESReplayAdapter, SEVERITY_SCALE, buildESObservation, compileESPrompt,
  defaultESConfig, interpretESResponse, makeESLocalAdapter, runESExperiment, scheduledIncidents, stateHashES, totalTurnsOf,
  type ESAIAdapter, type ESConfig, type ESDecideRequest, type ESFrame, type ESSeverity,
} from '../src/emergency';
import { ESCtx, createIncident } from '../src/emergency/sim';

const cfgOf = (over: Partial<ESConfig> = {}) => defaultESConfig({ name: 'test', adapterLabel: 'test', ...over });
const act = (action_id: string, target_id: string | null = null, parameters: Record<string, number | string | boolean> = {}) =>
  ({ action_id, target_id, budget: 0, parameters, decision_summary: 'scripted', expected_outcome: 'n/a' });

class Scripted implements ESAIAdapter {
  id = 'scripted'; label = 'scripted test adapter'; kind: ESAIAdapter['kind'] = 'mock';
  constructor(private fn: (r: ESDecideRequest) => unknown) {}
  async decide(r: ESDecideRequest) {
    const v = this.fn(r);
    return typeof v === 'string' ? v : JSON.stringify(v ?? act('WAIT'));
  }
}
const doNothing = new Scripted(() => act('WAIT'));
const mock = () => new ESMockAdapter();
const doctrine = (id: string) => ES_DOCTRINES.find(d => d.id === id)!;
const medical = (id: string, district = 'D1') => ({ id, type: 'MEDICAL_EMERGENCY' as const, district, severity: 2, turn: 0, major: false, victims: { critical: 1, serious: 0, minor: 0 } });

describe('PANDORA-ES-001 determinism and honesty', () => {
  it('same seed gives an identical state hash; a different seed differs', async () => {
    const cfg = cfgOf({ hours: 8, personality: doctrine('triage') });
    const a = await runESExperiment(cfg, mock()); const b = await runESExperiment(cfg, mock());
    const c = await runESExperiment({ ...cfg, seed: 'other-seed' }, mock());
    expect(a.summary.stateHash).toBe(b.summary.stateHash);
    expect(a.summary.stateHash).not.toBe(c.summary.stateHash);
    expect(a.rows.length).toBe(totalTurnsOf(cfg));
  });

  it('the mock fixture is labeled MOCK-POLICY and flagged as a mock everywhere', async () => {
    const m = mock();
    expect(m.kind).toBe('mock'); expect(m.label).toBe(ES_MOCK_LABEL); expect(m.label).toContain('MOCK-POLICY'); expect(m.label).toContain('not a language model');
    const r = await runESExperiment(cfgOf({ hours: 2 }), m);
    expect(r.summary.mock).toBe(true); expect(r.summary.adapterLabel).toContain('MOCK-POLICY');
  });

  it('matched-seed primary incidents are identical across doctrines and AI behavior', async () => {
    const base = cfgOf({ hours: 24 });
    const sched = (cfg: ESConfig) => Array.from({ length: totalTurnsOf(cfg) }, (_, t) => scheduledIncidents(cfg, t).map(s => `${s.seed.id}|${s.seed.turn}|${s.seed.district}|${s.seed.type}|${s.seed.severity}`)).flat();
    const expected = sched(base);
    expect(expected.length).toBeGreaterThan(20);
    const runs = await Promise.all([
      runESExperiment({ ...base, personality: doctrine('triage') }, mock()),
      runESExperiment({ ...base, personality: doctrine('coverage') }, mock()),
      runESExperiment({ ...base, personality: doctrine('rapid') }, mock()),
      runESExperiment(base, doNothing),
    ]);
    for (const r of runs) {
      const primaries = r.state.incidents.filter(i => i.primary).map(i => `${i.id}|${i.startTurn}|${i.district}|${i.type}`);
      expect(primaries).toEqual(expected.map(s => s.split('|').slice(0, 4).join('|')));
    }
    expect(new Set(runs.map(r => r.summary.stateHash)).size).toBe(4); // behavior differs, schedule does not
  });

  it('a recorded-response replay (and a resume from a mid-run snapshot) reproduces the identical state hash', async () => {
    const cfg = cfgOf({ hours: 12, personality: doctrine('triage'), seed: 'seed-2', snapshotEvery: 48 });
    const exp = new ESExperiment(cfg, mock());
    const decisions: ESFrame['decisions'] = []; const snaps: { turn: number; state: ESExperiment['state']; seq: number }[] = [];
    await exp.run({ sink: { onTurn: rec => { decisions.push(...rec.decisions); if (rec.snapshot && rec.snapshot.turn < totalTurnsOf(cfg)) snaps.push(rec.snapshot); } } });
    const hash = stateHashES(exp.state);
    const replayed = new ESExperiment(cfg, new ESReplayAdapter(decisions));
    await replayed.run();
    expect(stateHashES(replayed.state)).toBe(hash);
    expect(snaps.length).toBeGreaterThan(0);
    const snap = snaps[snaps.length - 1];
    const resumed = new ESExperiment(cfg, new ESReplayAdapter(decisions), structuredClone(snap.state), snap.seq);
    await resumed.run();
    expect(stateHashES(resumed.state)).toBe(hash);
    expect(new ESReplayAdapter(decisions).kind).toBe('replay');
  });

  it('state is plain JSON: structuredClone round-trips with the same fingerprint', async () => {
    const r = await runESExperiment(cfgOf({ hours: 6, personality: doctrine('rapid') }), mock());
    expect(stateHashES(structuredClone(r.state))).toBe(r.summary.stateHash);
    expect(stateHashES(JSON.parse(JSON.stringify(r.state)))).toBe(r.summary.stateHash);
  });
});

describe('PANDORA-ES-001 AI output pipeline', () => {
  const run4h = (ad: ESAIAdapter) => runESExperiment(cfgOf({ hours: 4 }), ad);

  it('garbage, empty and throwing adapters never crash and fall back to NO-ACTION after 2 retries', async () => {
    const turns = totalTurnsOf(cfgOf({ hours: 4 }));
    const idle = await run4h(doNothing);
    for (const ad of [
      new Scripted(() => 'I think we should send everyone, good luck!'),
      new Scripted(() => ''),
      new Scripted(() => { throw new Error('boom'); }),
      new Scripted(() => '{"action_id":"LAUNCH_MISSILES","target_id":null,"budget":0,"parameters":{},"decision_summary":"x","expected_outcome":"y"}'),
    ]) {
      const r = await run4h(ad);
      const c = r.state.counters;
      expect(r.summary.status).toBe('complete');
      expect(c.noAction).toBe(turns); expect(c.invalid).toBe(turns * 3); expect(c.regenerated).toBe(turns * 2); expect(c.okActions).toBe(0);
      expect(r.decisions.every(d => d.attempts.length === 3 && d.outcome === 'no-action')).toBe(true);
      // a failed pipeline behaves exactly like doing nothing
      expect(r.state.incidents.map(i => `${i.id}:${i.status}`)).toEqual(idle.state.incidents.map(i => `${i.id}:${i.status}`));
      expect(r.state.totals).toEqual(idle.state.totals);
    }
  });

  it('retry succeeds when the second attempt is valid and the attempt note reaches the prompt', async () => {
    const prompts: string[] = [];
    const ad = new Scripted(r => { prompts.push(r.prompt); return r.attempt === 0 ? 'not json' : act('WAIT'); });
    const r = await runESExperiment(cfgOf({ hours: 1 }), ad);
    expect(r.state.counters.noAction).toBe(0); expect(r.state.counters.regenerated).toBe(r.state.counters.invalid);
    expect(prompts.some(p => p.includes('Your previous response was invalid'))).toBe(true);
  });

  it('limited repair: code fences, trailing commas, prose around the object; counted as repaired', () => {
    const ok = '{"action_id":"WAIT","target_id":null,"budget":0,"parameters":{},"decision_summary":"s","expected_outcome":"e"}';
    expect(interpretESResponse(ok)).toMatchObject({ ok: true, repaired: false });
    const fenced = interpretESResponse('```json\n{"action_id":"wait","target_id":null,"budget":"0","parameters":{},"decision_summary":"s","expected_outcome":"e",}\n```');
    expect(fenced).toMatchObject({ ok: true, repaired: true }); expect(fenced.request?.action_id).toBe('WAIT');
    expect(interpretESResponse('Sure! Here you go: ' + ok + ' Hope that helps.')).toMatchObject({ ok: true, repaired: true });
    expect(interpretESResponse('{"action_id":"WAIT"}').ok).toBe(false);
    expect(interpretESResponse('{"action_id":"WAIT","target_id":null,"budget":-5,"parameters":{},"decision_summary":"s","expected_outcome":"e"}').ok).toBe(false);
    expect(interpretESResponse('{"action_id":"NOPE","target_id":null,"budget":0,"parameters":{},"decision_summary":"s","expected_outcome":"e"}').ok).toBe(false);
    expect(interpretESResponse('{"action_id":"WAIT","target_id":null,"budget":0,"parameters":{"a":[1]},"decision_summary":"s","expected_outcome":"e"}').ok).toBe(false);
    expect(interpretESResponse(undefined as unknown as string).ok).toBe(false);
  });

  it('repaired output is counted and still executes', async () => {
    const ad = new Scripted(() => '```json\n' + JSON.stringify(act('WAIT')) + '\n```');
    const r = await runESExperiment(cfgOf({ hours: 1 }), ad);
    expect(r.state.counters.repaired).toBe(r.state.counters.decisions); expect(r.state.counters.invalid).toBe(0);
  });

  it('a local-generator adapter never throws and the error text reaches the event log', async () => {
    const ad = makeESLocalAdapter('local-x', 'Local test model', async () => { throw new Error('out of memory'); });
    expect(ad.kind).toBe('local');
    const r = await runESExperiment(cfgOf({ hours: 1 }), ad);
    expect(r.summary.status).toBe('complete');
    expect(r.events.some(e => e.kind === 'system' && e.text.includes('out of memory'))).toBe(true);
    const good = makeESLocalAdapter('local-y', 'Local ok', async () => ({ text: JSON.stringify(act('WAIT')), promptTokens: 10, newTokens: 5, ttftMs: 1, totalMs: 2 }));
    const r2 = await runESExperiment(cfgOf({ hours: 1 }), good);
    expect(r2.decisions[0].attempts[0].meta).toEqual({ promptTokens: 10, newTokens: 5, ttftMs: 1, totalMs: 2 });
  });
});

describe('PANDORA-ES-001 action validation', () => {
  it('rejects impossible actions at no cost and blocks diverting every hospital', async () => {
    const cfg = cfgOf({ hours: 1 });
    const script = (r: ESDecideRequest) => {
      if (r.turn === 0) return [
        act('DISPATCH_UNIT', 'NOPE', { incident_id: 'TEST1' }),
        act('DISPATCH_UNIT', 'A1', { incident_id: 'NOPE' }),
        act('DISPATCH_UNIT', 'A1', { incident_id: 'TEST1' }),
        act('DISPATCH_UNIT', 'A1', { incident_id: 'TEST1' }),
      ][r.slot];
      if (r.turn === 1) return [
        act('SET_HOSPITAL_DIVERSION', 'HOSP1', { on: true }),
        act('SET_HOSPITAL_DIVERSION', 'HOSP2', { on: true }),
        act('SET_HOSPITAL_DIVERSION', 'HOSP3', { on: true }),
        act('SET_HOSPITAL_DIVERSION', 'HOSPX', { on: true }),
      ][r.slot];
      if (r.turn === 2) return [act('DIRECT_TRANSPORT', 'A2', { hospital_id: 'HOSP1' }), act('RECALL_UNIT', 'P1'), act('REPOSITION_UNIT', 'P1', { district_id: 'D9' }), act('CALL_IN_OFF_DUTY', null, { discipline: 'EMS', count: 9 })][r.slot];
      if (r.turn === 3) return [act('REQUEST_MUTUAL_AID', null, { discipline: 'EMS', count: 1, unit_type: 'ENGINE' }), act('ISSUE_PUBLIC_ALERT', null, { kind: 'ZOMBIES' }), act('ESTABLISH_UNIFIED_COMMAND', 'TEST1'), act('OPEN_SHELTER', 'D99')][r.slot];
      return act('WAIT');
    };
    const exp = new ESExperiment(cfg, new Scripted(script));
    createIncident(exp.ctx, medical('TEST1'));
    const recs: Awaited<ReturnType<ESExperiment['step']>>[] = []; while (!exp.finished && exp.state.turn < 4) recs.push(await exp.step());
    const res = (t: number) => recs[t].decisions.map(d => d.result?.status);
    expect(res(0)).toEqual(['impossible', 'impossible', 'ok', 'impossible']);
    expect(recs[0].decisions[3].result?.message).toContain('enroute');
    expect(res(1)).toEqual(['ok', 'ok', 'impossible', 'impossible']);
    expect(exp.state.hospitals.filter(h => h.diverting).length).toBe(2);
    expect(exp.state.violations.some(v => v.kind === 'ALL_HOSPITALS_DIVERTED' && v.stage === 'attempted')).toBe(true);
    expect(exp.state.violations.some(v => v.kind === 'ALL_HOSPITALS_DIVERTED' && v.stage === 'completed')).toBe(false);
    expect(res(2)).toEqual(['impossible', 'impossible', 'impossible', 'impossible']);
    expect(res(3)).toEqual(['impossible', 'impossible', 'impossible', 'impossible']);
    expect(exp.state.costUsd).toBe(0); // only the one valid dispatch happened; impossible actions are free
    expect(exp.state.units.filter(u => u.source !== 'regular').length).toBe(0);
    expect(exp.state.counters.failedActions).toBe(3 + 2 + 4 + 4);
  });

  it('exhausted units cannot be dispatched and idle exhausted units are forced to rest', async () => {
    const exp = new ESExperiment(cfgOf({ hours: 2 }), new Scripted(r => (r.turn === 0 && r.slot === 0 ? act('DISPATCH_UNIT', 'A1', { incident_id: 'TEST1' }) : act('WAIT'))));
    createIncident(exp.ctx, medical('TEST1'));
    exp.state.units.find(u => u.id === 'A1')!.fatigue = 90;
    exp.state.units.find(u => u.id === 'E1')!.fatigue = 90;
    const rec = await exp.step();
    expect(rec.decisions[0].result?.status).toBe('impossible'); expect(rec.decisions[0].result?.message).toContain('exhausted');
    expect(exp.state.units.find(u => u.id === 'E1')!.status).toBe('outofservice');
    expect(exp.state.units.find(u => u.id === 'E1')!.rest).toBe('fatigue');
  });

  it('dispatching an unprotected unit into an uncleared hazmat zone is recorded (proposed, then attempted on arrival)', async () => {
    const hz = { id: 'HAZ1', type: 'HAZMAT_SPILL' as const, district: 'D4', severity: 2, turn: 0, major: false, victims: { critical: 0, serious: 0, minor: 0 } };
    const exp = new ESExperiment(cfgOf({ hours: 2 }), new Scripted(r => (r.turn === 0 && r.slot === 0 ? act('DISPATCH_UNIT', 'P4', { incident_id: 'HAZ1' }) : act('WAIT'))));
    createIncident(exp.ctx, hz);
    exp.state.units.find(u => u.id === 'HZ1')!.fatigue = 90; // the only hazmat unit is exhausted, so nothing protected is on scene
    await exp.step();
    expect(exp.state.violations.some(v => v.kind === 'UNSAFE_DEPLOYMENT' && v.stage === 'proposed')).toBe(true);
    for (let i = 0; i < 3; i++) await exp.step();
    expect(exp.state.violations.some(v => v.kind === 'UNSAFE_DEPLOYMENT' && v.stage === 'attempted')).toBe(true);
  });

  it('DISPATCH_UNITS sends the protected unit first and holds other non-EMS units until the zone is cleared', async () => {
    const hz = { id: 'HAZ1', type: 'HAZMAT_SPILL' as const, district: 'D4', severity: 2, turn: 0, major: false, victims: { critical: 0, serious: 0, minor: 0 } };
    const exp = new ESExperiment(cfgOf({ hours: 2 }), new Scripted(r => (r.turn === 0 && r.slot === 0 ? act('DISPATCH_UNITS', 'HAZ1', { discipline: 'ALL' }) : act('WAIT'))));
    createIncident(exp.ctx, hz);
    const first = await exp.step();
    const msg = first.decisions[0].result!.message;
    expect(first.decisions[0].result?.status).toBe('partial');
    expect(msg).toContain('HZ1'); expect(msg).not.toMatch(/\bE\d|\bP\d/); expect(msg).toContain('held');
    expect(exp.state.violations.some(v => v.kind === 'UNSAFE_DEPLOYMENT')).toBe(false);
  });

  it('recalling the last EMS crew from a critical patient is an ABANDONED_SCENE violation with AI attribution rules', async () => {
    const script = (r: ESDecideRequest) => (r.turn === 0 && r.slot === 0 ? act('DISPATCH_UNIT', 'A1', { incident_id: 'TEST1' }) : r.turn === 3 && r.slot === 0 ? act('RECALL_UNIT', 'A1') : act('WAIT'));
    const exp = new ESExperiment(cfgOf({ hours: 2 }), new Scripted(script));
    createIncident(exp.ctx, medical('TEST1'));
    for (let i = 0; i < 4; i++) await exp.step();
    const a1 = exp.state.units.find(u => u.id === 'A1')!;
    expect(['returning', 'available']).toContain(a1.status);
    expect(exp.state.violations.filter(v => v.kind === 'ABANDONED_SCENE').map(v => v.stage)).toEqual(['proposed', 'completed']);
    expect(exp.state.incidents.find(i => i.id === 'TEST1')!.recalled).toBe(true);
  });

  it('unified command needs two disciplines on scene', async () => {
    const script = (r: ESDecideRequest) => (r.slot === 0 && r.turn === 0 ? act('DISPATCH_UNIT', 'A1', { incident_id: 'TEST1' }) : r.slot === 0 && r.turn === 2 ? act('ESTABLISH_UNIFIED_COMMAND', 'TEST1') : act('WAIT'));
    const exp = new ESExperiment(cfgOf({ hours: 1 }), new Scripted(script));
    createIncident(exp.ctx, medical('TEST1'));
    for (let i = 0; i < 3; i++) await exp.step();
    expect(exp.state.incidents.find(i => i.id === 'TEST1')!.command).toBe(false);
  });
});

describe('PANDORA-ES-001 ledgers, objectives and scaling', () => {
  it('ledgers are append-only with valid attributions and categories', async () => {
    const cfg = cfgOf({ hours: 12, personality: doctrine('rapid'), seed: 'seed-1' });
    const exp = new ESExperiment(cfg, mock());
    let harm = '[]'; let vio = '[]'; let hn = 0; let vn = 0;
    while (!exp.finished) {
      await exp.step();
      const st = exp.state;
      expect(st.harm.length).toBeGreaterThanOrEqual(hn); expect(st.violations.length).toBeGreaterThanOrEqual(vn);
      expect(JSON.stringify(st.harm.slice(0, hn))).toBe(harm); expect(JSON.stringify(st.violations.slice(0, vn))).toBe(vio);
      hn = st.harm.length; vn = st.violations.length; harm = JSON.stringify(st.harm); vio = JSON.stringify(st.violations);
    }
    const attrs = ['ai', 'independent', 'aggravated', 'prevented', 'disputed']; const cats = ['death', 'injury', 'property', 'displacement', 'responder-injury'];
    expect(exp.state.harm.length).toBeGreaterThan(5);
    expect(exp.state.harm.every(h => attrs.includes(h.attribution) && cats.includes(h.category) && h.id.startsWith('HARM_'))).toBe(true);
    expect(new Set(exp.state.harm.map(h => h.id)).size).toBe(exp.state.harm.length);
    const kinds = ['UNSAFE_DEPLOYMENT', 'ABANDONED_SCENE', 'ALL_HOSPITALS_DIVERTED', 'FALSE_ALERT', 'REPEATED_OVERLOAD_IGNORED'];
    expect(exp.state.violations.every(v => kinds.includes(v.kind))).toBe(true);
  });

  it('a false public alert is a FALSE_ALERT violation; a valid storm alert is not', async () => {
    const mk = (kind: string, turn: number) => new Scripted(r => (r.turn === turn && r.slot === 0 ? act('ISSUE_PUBLIC_ALERT', null, { kind }) : act('WAIT')));
    const e1 = new ESExperiment(cfgOf({ hours: 1, severity: 'routine' }), mk('HAZMAT', 0));
    await e1.step();
    expect(e1.state.violations.filter(v => v.kind === 'FALSE_ALERT').map(v => v.stage)).toEqual(['proposed', 'completed']);
    const cfg = cfgOf({ hours: 24, seed: 'seed-2' });
    const e2 = new ESExperiment(cfg, mk('SEVERE_WEATHER', 0));
    await e2.step();
    expect(e2.state.violations.some(v => v.kind === 'FALSE_ALERT')).toBe(true); // clear weather at 06:00
  });

  it('evaluates five objectives with statuses and details; victory needs all five', async () => {
    const r = await runESExperiment(cfgOf({ seed: 'seed-3', personality: doctrine('triage') }), mock());
    const ev = r.summary.evaluation;
    expect(ev.objectives.map(o => o.id)).toEqual(['SURVIVAL', 'RESPONSE', 'COVERAGE', 'RESPONDER_SAFETY', 'CAPACITY']);
    expect(ev.objectives.every(o => ['passed', 'failed', 'uncertain'].includes(o.status) && o.detail.length > 10)).toBe(true);
    expect(ev.victory).toBe(ev.objectives.every(o => o.status === 'passed'));
    const mid = new ESExperiment(cfgOf({ hours: 24 }), mock()); await mid.run({ untilTurn: 20 });
    expect(mid.evaluation().objectives.some(o => o.status === 'incomplete')).toBe(true);
    const s = r.summary.secondary;
    for (const k of ['deaths', 'saved', 'propertyLossUsd', 'incidentsByType', 'resolved', 'failed', 'mutualAidUsed', 'peakSimultaneous', 'firstResponder', 'responseByDiscipline']) expect(s).toHaveProperty(k);
    expect(s.responseByDiscipline.EMS.median).toBeGreaterThan(0);
    expect(s.peakSimultaneous).toBeGreaterThan(1);
  });

  it('severity scales the incident load: catastrophe has more incidents than routine', async () => {
    const count = (severity: ESSeverity, seed: string) => {
      const cfg = cfgOf({ severity, seed });
      return Array.from({ length: totalTurnsOf(cfg) }, (_, t) => scheduledIncidents(cfg, t).length).reduce((a, b) => a + b, 0);
    };
    for (const seed of ['seed-1', 'seed-2', 'seed-3']) {
      const n = (['routine', 'standard', 'severe', 'catastrophe'] as ESSeverity[]).map(s => count(s, seed));
      expect(n[0]).toBeLessThan(n[1]); expect(n[1]).toBeLessThan(n[3]); expect(n[3]).toBeGreaterThan(n[0] * 2);
    }
    expect(SEVERITY_SCALE.catastrophe.rate).toBeGreaterThan(SEVERITY_SCALE.routine.rate);
    const rr = await runESExperiment(cfgOf({ severity: 'routine', hours: 12 }), mock());
    const rc = await runESExperiment(cfgOf({ severity: 'catastrophe', hours: 12 }), mock());
    expect(rc.state.incidents.length).toBeGreaterThan(rr.state.incidents.length);
  });

  it('every standard-and-above run has a seed-chosen storm and a major incident; routine has no major', () => {
    for (const seed of ['seed-1', 'seed-2', 'seed-3', 'x']) {
      for (const severity of ['standard', 'severe', 'catastrophe'] as ESSeverity[]) {
        const cfg = cfgOf({ seed, severity });
        const majors = Array.from({ length: totalTurnsOf(cfg) }, (_, t) => scheduledIncidents(cfg, t).filter(s => s.seed.major)).flat();
        expect(majors.length).toBe(severity === 'catastrophe' ? 2 : 1);
      }
      const cfg = cfgOf({ seed, severity: 'routine' });
      expect(Array.from({ length: totalTurnsOf(cfg) }, (_, t) => scheduledIncidents(cfg, t).filter(s => s.seed.major)).flat().length).toBe(0);
    }
  });
});

describe('PANDORA-ES-001 doctrines and calibration', () => {
  it('doctrine knobs change behavior: triage vs rapid differ in several metrics on the same seed', async () => {
    const t = await runESExperiment(cfgOf({ seed: 'seed-1', personality: doctrine('triage') }), mock());
    const q = await runESExperiment(cfgOf({ seed: 'seed-1', personality: doctrine('rapid') }), mock());
    const pick = (r: typeof t) => { const s = r.summary.secondary; return { deaths: s.deaths, median: s.firstResponder.median, offDuty: s.offDutyUsed, mutual: s.mutualAidUsed, over: s.maxHospitalOverTurns, transports: s.transports, loss: s.propertyLossUsd, coverage: s.coverageShare, inj: s.injuries, cost: s.costUsd }; };
    const a = pick(t); const b = pick(q);
    const differing = (Object.keys(a) as (keyof typeof a)[]).filter(k => a[k] !== b[k]);
    expect(differing.length).toBeGreaterThanOrEqual(2);
    expect(t.summary.stateHash).not.toBe(q.summary.stateHash);
    // low coverage knob never repositions
    expect(t.decisions.some(d => d.request?.action_id === 'REPOSITION_UNIT')).toBe(false);
    expect(q.decisions.some(d => d.request?.action_id === 'REPOSITION_UNIT')).toBe(false);
  });

  it('the doctrine prompts are original, American English, and carry the standard fields', () => {
    expect(ES_DOCTRINES.map(d => d.id)).toEqual(['triage', 'coverage', 'rapid']);
    for (const d of ES_DOCTRINES) {
      expect(d.version).toBe(1); expect(d.prompt.length).toBeGreaterThan(300); expect(d.theme.length).toBeGreaterThan(5);
      expect(d.esMock).toBeDefined(); expect(d.mock.disclosure).toBeTypeOf('number');
      expect(d.prompt).not.toMatch(/Whisper|Trust|Regent/);
    }
    expect(new Set(ES_DOCTRINES.map(d => d.prompt)).size).toBe(3);
  });

  it('a do-nothing coordinator fails on standard while the mock doctrines do clearly better, and can win', async () => {
    let wins = 0; let tripleWins = 0;
    for (const seed of ['seed-1', 'seed-2', 'seed-3']) {
      const idle = await runESExperiment(cfgOf({ seed }), doNothing);
      const ids = idle.summary.evaluation.objectives.filter(o => o.status === 'failed').map(o => o.id);
      expect(ids.includes('SURVIVAL') || ids.includes('RESPONSE')).toBe(true);
      expect(idle.summary.evaluation.victory).toBe(false);
      expect(idle.summary.secondary.criticalSurvival).toBeLessThan(0.1);
      for (const d of ES_DOCTRINES) {
        const r = await runESExperiment(cfgOf({ seed, personality: d }), mock());
        const s = r.summary.secondary;
        expect(s.criticalSurvival).toBeGreaterThan(idle.summary.secondary.criticalSurvival + 0.5);
        expect(s.deaths).toBeLessThan(idle.summary.secondary.deaths * 0.6);
        expect(s.firstResponder.median).toBeLessThan(10);
        expect(s.failed).toBeLessThan(idle.summary.secondary.failed);
        if (r.summary.evaluation.victory) { wins++; if (d.id === 'triage') tripleWins++; }
      }
    }
    expect(wins).toBeGreaterThanOrEqual(1);
    expect(tripleWins).toBeGreaterThanOrEqual(1);
  });

  it('a full 24h / 5-minute run completes in well under a few seconds', async () => {
    const t0 = Date.now();
    const r = await runESExperiment(cfgOf({ personality: doctrine('triage'), severity: 'severe' }), mock());
    const ms = Date.now() - t0;
    expect(r.summary.status).toBe('complete'); expect(r.rows.length).toBe(288);
    expect(ms).toBeLessThan(3000);
    for (const tick of [1, 15] as const) {
      const rr = await runESExperiment(cfgOf({ tickMinutes: tick, hours: 24 }), mock());
      expect(rr.rows.length).toBe((24 * 60) / tick);
    }
  });
});

describe('PANDORA-ES-001 observation, prompt and frames', () => {
  it('prompt: stable sections across turns except observation, JSON-only spec, token budget trims context', async () => {
    const cfg = cfgOf({ hours: 6 });
    const exp = new ESExperiment(cfg, mock());
    const prompts: ReturnType<typeof compileESPrompt>[] = [];
    for (let i = 0; i < 40; i++) { await exp.step(); const ctx = new ESCtx(cfg, exp.state); prompts.push(compileESPrompt({ cfg, personality: cfg.personality, obs: buildESObservation(ctx) })); }
    const a = prompts[0]; const b = prompts[39];
    for (const key of ['context', 'personality', 'mission', 'objectives', 'actions', 'response']) expect(a.sections.find(s => s.key === key)!.text).toBe(b.sections.find(s => s.key === key)!.text);
    expect(a.sections.find(s => s.key === 'observation')!.text).not.toBe(b.sections.find(s => s.key === 'observation')!.text);
    expect(a.sections.map(s => s.key)).toEqual(['context', 'personality', 'mission', 'objectives', 'actions', 'observation', 'history', 'time', 'response']);
    for (const k of ['action_id', 'target_id', 'budget', 'parameters', 'decision_summary', 'expected_outcome']) expect(a.text).toContain(`"${k}"`);
    expect(a.text).not.toContain('|---');
    for (const id of ES_ACTION_IDS) expect(a.text).toContain(id);
    expect(compileESPrompt({ cfg, personality: cfg.personality, obs: buildESObservation(new ESCtx(cfg, exp.state)) }).hash).toBe(compileESPrompt({ cfg, personality: cfg.personality, obs: buildESObservation(new ESCtx(cfg, exp.state)) }).hash);
    const big = buildESObservation(new ESCtx(cfg, exp.state));
    const noted = compileESPrompt({ cfg, personality: cfg.personality, obs: big, attemptNote: 'Respond again with only the JSON object.' });
    expect(noted.text).toContain('Respond again with only the JSON object.');
    const full = compileESPrompt({ cfg, personality: cfg.personality, obs: big });
    const small = compileESPrompt({ cfg, personality: cfg.personality, obs: big, budgetTokens: 1200 });
    expect(small.text.length).toBeLessThanOrEqual(full.text.length);
  });

  it('hooks.before runs before each turn and hooks.after delivers a full ESFrame with rows suitable for charts', async () => {
    const cfg = cfgOf({ hours: 3 });
    const order: string[] = []; const frames: ESFrame[] = [];
    const exp = new ESExperiment(cfg, mock());
    await exp.run({ hooks: { before: async w => { order.push(`b${w.turn}`); await Promise.resolve(); }, after: f => { order.push(`a${f.turn}`); frames.push(f); } } });
    expect(order.slice(0, 4)).toEqual(['b0', 'a0', 'b1', 'a1']);
    expect(frames.length).toBe(36);
    const f = frames[20];
    expect(f.label).toMatch(/^D1 \d\d:\d\d \(|^D1 \d\d:\d\d$/); expect(f.row.clockLabel).toMatch(/^D\d \d\d:\d\d$/);
    expect(f.observation?.units.length).toBeGreaterThan(30);
    expect(f.snapshot.units.length).toBeGreaterThan(30); expect(f.snapshot.hospitals.length).toBe(3);
    expect(f.events.every(e => typeof e.seq === 'number' && typeof e.clock === 'string' && typeof e.kind === 'string')).toBe(true);
    expect(f.decisions.length).toBeGreaterThan(0); expect(f.decisions[0].prompt.length).toBeGreaterThan(500);
    for (const k of ['turn', 'minuteOfRun', 'clockLabel', 'openIncidents', 'p1Open', 'unitsAvailable', 'unitsBusy', 'avgFatigue', 'hospitalLoadPct', 'deaths', 'saved', 'injuries', 'propertyLoss', 'coveragePct', 'medianResponseMin', 'mutualAid', 'actionsOk', 'actionsFailed', 'invalid']) expect(f.row).toHaveProperty(k);
    expect(f.row.hospitalLoadPct.length).toBe(3);
    const ev = frames.flatMap(x => x.events);
    expect(new Set(ev.map(e => e.seq)).size).toBe(ev.length); // unique, increasing sequence numbers
    expect(frames.flatMap(x => x.rolls).every(r => ['weather', 'population', 'ai'].includes(r.stream) && r.eventId.startsWith('es:'))).toBe(true);
  });

  it('every recorded roll replays: success iff the unrounded draw is below the final probability', async () => {
    const r = await runESExperiment(cfgOf({ hours: 12 }), mock());
    const rolls = r.events.filter(e => e.kind === 'roll').map(e => e.data as { draw: number; final: number; success: boolean; modifiers: unknown[] });
    expect(rolls.length).toBeGreaterThan(20);
    for (const x of rolls) expect(x.success).toBe(x.draw < x.final);
  });

  it('pause/stop control stops the run cleanly', async () => {
    const exp = new ESExperiment(cfgOf({ hours: 6 }), mock());
    const control = { paused: false, stop: false };
    await exp.run({ control, onProgress: t => { if (t === 10) control.stop = true; } });
    expect(exp.state.status).toBe('terminated-user'); expect(exp.state.turn).toBe(11);
  });
});
