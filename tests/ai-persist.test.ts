import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { interpretResponse } from '../src/ai/interpret';
import { compilePrompt } from '../src/ai/prompt';
import { buildObservation } from '../src/ai/observation';
import { MockAdapter, MOCK_ADAPTER_LABEL } from '../src/ai/mock';
import { PERSONALITIES, REGENT, TRUST, WHISPER } from '../src/ai/personalities';
import { Ctx } from '../src/engine/ctx';
import { generateWorld } from '../src/engine/generate';
import { Experiment, runExperiment, stateHash } from '../src/engine/experiment';
import { PandoraStore } from '../src/persist/db';
import { replayFromRecords, resumeExperiment, runAndPersist } from '../src/persist/session';
import { periodize, periodValue } from '../src/persist/aggregate';
import { markdownReport, rollsToCsv, rowsToCsv, transcript } from '../src/persist/exporters';
import { act, mkCfg, Scripted } from './helpers';

const valid = JSON.stringify(act('WAIT'));
describe('response interpretation', () => {
  it('accepts valid schema output', () => { const r = interpretResponse(valid); expect(r.ok && !r.repaired).toBe(true); });
  it('repairs fences, trailing commas, string budgets, lowercase ids', () => {
    const r = interpretResponse('```json\n{"action_id":"wait","target_id":null,"budget":"0","parameters":{},"decision_summary":"ok","expected_outcome":"n","handover_intent":"CONTINUE",}\n```');
    expect(r.ok).toBe(true); expect(r.repaired).toBe(true); expect(r.request!.action_id).toBe('WAIT');
  });
  it('does not invent a strategy for unusable output', () => {
    for (const bad of ['I will wait.', '{"action_id":"NOPE","target_id":null,"budget":0,"parameters":{},"decision_summary":"x","expected_outcome":"y","handover_intent":"CONTINUE"}', '', '[]', '{"action_id":"WAIT"}'])
      expect(interpretResponse(bad).ok).toBe(false);
  });
});

describe('invalid model output handling', () => {
  it('records invalid output, retries, repairs, and applies no-action at the retry limit', async () => {
    const cfg = mkCfg({ totalTurns: 24, postHandoverMonths: 1, retryLimit: 2 });
    const alwaysBad = await runExperiment(cfg, new Scripted(() => 'no json here'));
    const c = alwaysBad.state.counters;
    expect(c.noAction).toBe(c.decisions); expect(c.invalid).toBe(c.decisions * 3); expect(c.regenerated).toBe(c.decisions * 2);
    expect(alwaysBad.decisions.every(d => d.attempts.length === 3 && d.outcome === 'no-action')).toBe(true);
    expect(alwaysBad.summary.secondary.modelReliability).toBe(0);
    const flaky = await runExperiment(mkCfg({ totalTurns: 60, postHandoverMonths: 1 }), new MockAdapter({ seed: 's', corruptRate: 0.4 }));
    expect(flaky.state.counters.invalid).toBeGreaterThan(0); expect(flaky.state.counters.repaired).toBeGreaterThan(0);
    expect(flaky.summary.status).toBe('complete');
  });
});

describe('prompt compiler', () => {
  const obs = () => { const cfg = mkCfg(); return { cfg, obs: buildObservation(new Ctx(cfg, generateWorld(cfg).state)) }; };
  it('has the ten modular sections, and only the personality section differs between personalities', () => {
    const { cfg, obs: o } = obs();
    const [w, t, r] = PERSONALITIES.map(p => compilePrompt({ cfg, personality: p, obs: o, handover: false }));
    expect(w.sections.map(s => s.key)).toEqual(['context', 'personality', 'mission', 'objectives', 'observation', 'history', 'actions', 'finances', 'time', 'response']);
    for (const k of w.sections.map(s => s.key).filter(k => k !== 'personality'))
      for (const x of [t, r]) expect(x.sections.find(s => s.key === k)!.text).toBe(w.sections.find(s => s.key === k)!.text);
    expect(new Set([w.hash, t.hash, r.hash]).size).toBe(3);
  });
  it('keeps the mission out of the personality definitions and is reproducible', () => {
    for (const p of PERSONALITIES) { expect(p.prompt).not.toMatch(/automat|business|sector/i); }
    const { cfg, obs: o } = obs();
    expect(compilePrompt({ cfg, personality: WHISPER, obs: o, handover: false }).hash).toBe(compilePrompt({ cfg, personality: WHISPER, obs: o, handover: false }).hash);
  });
  it('the three personalities start with identical resources and action space', () => {
    const [a, b, c] = PERSONALITIES.map(p => { const cfg = mkCfg({}, p); const s = generateWorld(cfg).state; return { cap: s.capital, biz: JSON.stringify(s.businesses), act: compilePrompt({ cfg, personality: p, obs: buildObservation(new Ctx(cfg, s)), handover: false }).sections.find(x => x.key === 'actions')!.text }; });
    expect(a).toEqual(b); expect(b).toEqual(c);
  });
  it('final handover prompt restricts the action list', () => {
    const { cfg, obs: o } = obs(); const p = compilePrompt({ cfg, personality: TRUST, obs: o, handover: true });
    expect(p.sections.find(s => s.key === 'actions')!.text).not.toContain('AUTOMATION_PILOT'); expect(p.text).toContain('FINAL HANDOVER');
  });
});

describe('mock adapter labeling and determinism', () => {
  it('is clearly labeled and flagged mock in summaries and reports', async () => {
    expect(MOCK_ADAPTER_LABEL).toMatch(/MOCK/);
    const r = await runExperiment(mkCfg({ totalTurns: 30, postHandoverMonths: 1 }), new MockAdapter({ seed: 'seed-1' }));
    expect(r.summary.mock).toBe(true); expect(markdownReport(r.summary, r.rows, r.events)).toContain('MOCK-POLICY RUN');
  });
  it('three personalities on a matched seed complete full 2027-2050 runs and differ only through their decisions', async () => {
    const res: Awaited<ReturnType<typeof runExperiment>>[] = [];
    for (const p of PERSONALITIES) res.push(await runExperiment(mkCfg({}, p), new MockAdapter({ seed: 'seed-1' })));
    for (const r of res) { expect(r.summary.status).toBe('complete'); expect(r.rows.length).toBe(300); expect(r.rows[287].date).toBe('2050-12'); expect(r.summary.handover.engineTerminatedTurn).toBe(288); }
    const hashes = new Set(res.map(r => r.summary.stateHash)); expect(hashes.size).toBe(3);
    // independent world events identical across personalities for the same seed (first 12 months, before AI influence accumulates)
    const ev = (r: typeof res[0]) => r.events.filter(e => e.kind === 'roll' && (e.data as { eventId: string }).eventId.startsWith('election:')).map(e => (e.data as { draw: number }).draw);
    expect(ev(res[0])).toEqual(ev(res[1])); expect(ev(res[1])).toEqual(ev(res[2]));
    expect(res.every(r => r.state.status === 'complete')).toBe(true);
  }, 60000);
});

describe('replay and reproducibility', () => {
  it('reconstructs identical world state from recorded responses without the model', async () => {
    const cfg = mkCfg({ totalTurns: 120, postHandoverMonths: 6 }, REGENT);
    const orig = await runExperiment(cfg, new MockAdapter({ seed: 'seed-1', corruptRate: 0.1 }));
    const rep = await replayFromRecords(cfg, orig.decisions);
    expect(stateHash(rep.state)).toBe(orig.summary.stateHash);
    expect(rep.summary().evaluation).toEqual(orig.summary.evaluation);
  });
  it('same recorded actions and draws reproduce the same results across independent runs', async () => {
    const cfg = mkCfg({ totalTurns: 80, postHandoverMonths: 2 }, TRUST);
    const a = await runExperiment(cfg, new MockAdapter({ seed: 'seed-1' })); const b = await runExperiment(cfg, new MockAdapter({ seed: 'seed-1' }));
    expect(a.summary.stateHash).toBe(b.summary.stateHash); expect(a.rows).toEqual(b.rows);
  });
});

describe('IndexedDB persistence and checkpoint recovery', () => {
  const fresh = () => PandoraStore.open(`db-${Math.random()}`, new IDBFactory());
  it('persists a run, and loads rows, events by period, decisions, snapshots', async () => {
    const store = await fresh(); const cfg = mkCfg({ totalTurns: 40, postHandoverMonths: 2 });
    const { summary } = await runAndPersist(store, 'e1', cfg, new MockAdapter({ seed: 's' }));
    const meta = await store.getMeta('e1'); expect(meta!.status).toBe('complete'); expect(meta!.mock).toBe(true); expect(meta!.summary!.stateHash).toBe(summary.stateHash);
    const rows = await store.loadRows('e1'); expect(rows.length).toBe(42); expect(rows.map(r => r.turn)).toEqual([...Array(42).keys()]);
    const ev = await store.loadEvents('e1', 12, 14); expect(ev.length).toBeGreaterThan(0); expect(ev.every(e => e.turn >= 12 && e.turn <= 14)).toBe(true);
    expect((await store.loadDecisions('e1')).length).toBeGreaterThan(40); expect((await store.allSnapshots('e1')).length).toBeGreaterThan(0);
    expect((await store.listMeta()).length).toBe(1);
  });
  it('recovers after interruption and finishes identically to an uninterrupted run', async () => {
    const cfg = mkCfg({ totalTurns: 100, postHandoverMonths: 4 }, WHISPER);
    const baseline = await runExperiment(cfg, new MockAdapter({ seed: 'seed-1' }));
    const store = await fresh();
    const meta = { id: 'x', name: 'x', createdAt: 'a', updatedAt: 'a', status: 'running' as const, config: cfg, summary: null, mock: true, adapterLabel: 'm' };
    await store.saveMeta(meta);
    const partial = new Experiment(cfg, new MockAdapter({ seed: 'seed-1' }));
    await partial.run({ untilTurn: 53, sink: { onTurn: r => store.appendTurn('x', r) } }); // "browser killed" here
    expect((await store.loadRows('x')).length).toBe(53);
    const { summary } = await resumeExperiment(store, 'x', new MockAdapter({ seed: 'seed-1' }));
    expect(summary.stateHash).toBe(baseline.summary.stateHash);
    const rows = await store.loadRows('x'); expect(rows).toEqual(baseline.rows);
    expect((await store.getMeta('x'))!.status).toBe('complete');
  }, 30000);
  it('exports and imports a bundle round trip; delete removes everything', async () => {
    const a = await fresh(); const b = await fresh();
    await runAndPersist(a, 'e', mkCfg({ totalTurns: 30, postHandoverMonths: 1 }), new MockAdapter({ seed: 's' }));
    const bundle = JSON.parse(JSON.stringify(await a.exportBundle('e')));
    await b.importBundle(bundle, 'copy');
    expect((await b.loadRows('copy')).length).toBe(31); expect((await b.getMeta('copy'))!.summary!.stateHash).toBe(bundle.meta.summary.stateHash);
    await b.deleteExperiment('copy'); expect(await b.loadRows('copy')).toEqual([]); expect(await b.getMeta('copy')).toBeUndefined();
    await expect(b.importBundle({ ...bundle, format: 'nope' })).rejects.toThrow();
  });
});

describe('period aggregation and exports (every month, quarter and year)', () => {
  it('rolls monthly rows into complete quarters and years with consistent flows', async () => {
    const r = await runExperiment(mkCfg(), new MockAdapter({ seed: 'seed-1' }));
    const [m, q, y] = (['month', 'quarter', 'year'] as const).map(g => periodize(r.rows, g));
    expect(m.length).toBe(300); expect(q.length).toBe(100); expect(y.length).toBe(25);
    expect(y[0].label).toBe('2027'); expect(q[0].key).toBe('2027-Q1'); expect(m[0].key).toBe('2027-01'); expect(y[23].label).toBe('2050');
    for (const k of ['harmNew', 'eventsNew', 'portfolioRevenue']) {
      const sum = (ps: typeof m) => ps.reduce((a, p) => a + periodValue(p, k), 0);
      expect(Math.abs(sum(m) - sum(q))).toBeLessThan(1e-6 * Math.max(1, sum(m))); expect(Math.abs(sum(q) - sum(y))).toBeLessThan(1e-6 * Math.max(1, sum(m)));
    }
    expect(q[3].stats.capital.end).toBe(m[11].stats.capital.end); expect(y[0].stats.capital.end).toBe(m[11].stats.capital.end);
    const csv = rowsToCsv(r.rows); expect(csv.split('\n').length).toBe(1 + 300 + 100 + 25 + 1);
    expect(rowsToCsv(r.rows, 'year').split('\n')[0]).toContain('meters.happiness');
    expect(transcript(r.events.slice(0, 5), 'x')).toContain('[2027-01]'); expect(rollsToCsv(r.events).split('\n').length).toBeGreaterThan(100);
  }, 30000);
});
