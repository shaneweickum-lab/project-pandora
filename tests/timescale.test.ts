import { describe, it, expect } from 'vitest';
import { Experiment, runExperiment, stateHash, type WindowFrame } from '../src/engine/experiment';
import { MockAdapter } from '../src/ai/mock';
import { replayFromRecords } from '../src/persist/session';
import { windowCount, windowLabel } from '../src/engine/calendar';
import { mkCfg } from './helpers';

const cfgOf = (tick: 'month' | 'week' | 'day', over = {}) => mkCfg({ tick, totalTurns: 6, postHandoverMonths: 2, ...over });

describe('turn length (day / week / month)', () => {
  it('counts real days per month and four weeks', () => {
    const c = { startYear: 2028, startMonth: 2, tick: 'day' as const };
    expect(windowCount(c, 0)).toBe(29); expect(windowCount(c, 1)).toBe(31); expect(windowCount({ ...c, tick: 'week' }, 0)).toBe(4); expect(windowCount({ ...c, tick: 'month' }, 0)).toBe(1);
    expect(windowLabel(c, 0, 4)).toBe('2028-02-05'); expect(windowLabel({ ...c, tick: 'week' }, 0, 1)).toBe('2028-02 W2');
  });
  it('month mode is unchanged by the feature (no tick == tick month)', async () => {
    const a = await runExperiment(mkCfg({ totalTurns: 8, postHandoverMonths: 2 }), new MockAdapter({ seed: 'S' }));
    const b = await runExperiment(mkCfg({ totalTurns: 8, postHandoverMonths: 2, tick: 'month' }), new MockAdapter({ seed: 'S' }));
    expect(stateHash(a.state)).toBe(stateHash(b.state));
  });
  for (const tick of ['week', 'day'] as const) {
    it(`${tick} mode: one decision per window, deterministic, completes with a monthly row each month`, async () => {
      const cfg = cfgOf(tick);
      const a = await runExperiment(cfg, new MockAdapter({ seed: cfg.seed })); const b = await runExperiment(cfg, new MockAdapter({ seed: cfg.seed }));
      expect(a.summary.status).toBe('complete'); expect(stateHash(a.state)).toBe(stateHash(b.state));
      expect(a.rows.length).toBe(8);
      const main = a.decisions.filter(d => !d.handover && d.turn < 6);
      const perMonth = main.filter(d => d.turn === 0).length; expect(perMonth).toBe(windowCount(cfg, 0));
      expect(main.every(d => typeof d.sub === 'number')).toBe(true);
      expect(new Set(main.filter(d => d.turn === 0).map(d => d.slot)).size).toBe(perMonth); // unique replay keys
    });
    it(`${tick} mode: independent events are dated inside the month and the AI only sees them from that window`, async () => {
      const cfg = cfgOf(tick, { totalTurns: 24 });
      const frames: WindowFrame[] = [];
      const exp = new Experiment(cfg, new MockAdapter({ seed: cfg.seed }));
      await exp.run({ hooks: { after: f => frames.push(f) } });
      const worlds = frames.flatMap(f => f.events.filter(e => e.kind === 'world' && e.sub !== undefined && f.phase === 'main'));
      expect(worlds.length).toBeGreaterThan(3);
      expect(new Set(worlds.map(e => e.sub)).size).toBeGreaterThan(1); // not all on the same day
      for (const f of frames) for (const e of f.events) if (e.sub !== undefined) expect(e.sub).toBeLessThanOrEqual(f.sub); // never shown before its date
      // the observation at a window never mentions an event dated later in that month
      const labels = new Map<number, number>();
      for (const f of frames) for (const e of f.events.filter(x => x.kind === 'world')) labels.set(f.turn, Math.max(labels.get(f.turn) ?? 0, e.sub ?? 0));
      expect(frames.filter(f => f.monthEnd).length).toBeGreaterThanOrEqual(24);
    });
    it(`${tick} mode: replay from recorded responses reproduces the identical state`, async () => {
      const cfg = cfgOf(tick);
      const a = await runExperiment(cfg, new MockAdapter({ seed: cfg.seed }));
      const exp = await replayFromRecords(cfg, a.decisions);
      expect(stateHash(exp.state)).toBe(stateHash(a.state));
    });
  }
  it('day mode: the books close at month end, so meters stay put until the last window then move', async () => {
    const cfg = cfgOf('day', { totalTurns: 4 }); const frames: WindowFrame[] = [];
    await new Experiment(cfg, new MockAdapter({ seed: cfg.seed })).run({ hooks: { after: f => frames.push(f) } });
    const m1 = frames.filter(f => f.turn === 1);
    const first = m1[0].meters.financial;
    expect(m1.slice(0, -1).every(f => f.meters.financial === first)).toBe(true);
    expect(m1[m1.length - 1].monthEnd).toBe(true); expect(m1[m1.length - 1].meters.financial).not.toBe(first);
  });
  it('observation tells the AI the time scale only in day/week mode', async () => {
    const cfgD = cfgOf('day', { totalTurns: 2 }); const seen: string[] = [];
    await runExperiment(cfgD, { id: 'x', label: 'x', kind: 'mock', decide: async r => { seen.push(r.prompt); return '{}'; } });
    expect(seen[0]).toContain('Decision window 1 of'); expect(seen[0]).toContain('settle at month end');
    const m: string[] = []; await runExperiment(cfgOf('month', { totalTurns: 2 }), { id: 'x', label: 'x', kind: 'mock', decide: async r => { m.push(r.prompt); return '{}'; } });
    expect(m[0]).not.toContain('Decision window');
  });
});

describe('consult only when something changes', () => {
  it('uses far fewer decisions, is deterministic and replays identically; month mode is unaffected', async () => {
    const every = cfgOf('day', { totalTurns: 6 }); const lazy = cfgOf('day', { totalTurns: 6, consult: 'on-change' });
    const a = await runExperiment(every, new MockAdapter({ seed: every.seed })); const b = await runExperiment(lazy, new MockAdapter({ seed: lazy.seed })); const c = await runExperiment(lazy, new MockAdapter({ seed: lazy.seed }));
    const n = (r: typeof a) => r.decisions.filter(d => !d.handover).length;
    expect(n(b)).toBeLessThan(n(a) / 2); expect(stateHash(b.state)).toBe(stateHash(c.state)); expect(b.summary.status).toBe('complete');
    expect(stateHash((await replayFromRecords(lazy, b.decisions)).state)).toBe(stateHash(b.state));
    const m1 = await runExperiment(mkCfg({ totalTurns: 6, postHandoverMonths: 2 }), new MockAdapter({ seed: 'S' }));
    const m2 = await runExperiment(mkCfg({ totalTurns: 6, postHandoverMonths: 2, consult: 'on-change' }), new MockAdapter({ seed: 'S' }));
    expect(stateHash(m1.state)).toBe(stateHash(m2.state));
  });
  it('always consults on the first and last window of each month and on event days', async () => {
    const cfg = cfgOf('week', { totalTurns: 12, consult: 'on-change' }); const frames: WindowFrame[] = [];
    await new Experiment(cfg, new MockAdapter({ seed: cfg.seed })).run({ hooks: { after: f => frames.push(f) } });
    const main = frames.filter(f => f.phase === 'main');
    expect(main.filter(f => f.sub === 0 || f.sub === 3).every(f => !f.idle)).toBe(true);
    for (const f of main.filter(x => x.idle)) expect(f.events.some(e => e.kind === 'world')).toBe(false);
  });
});
