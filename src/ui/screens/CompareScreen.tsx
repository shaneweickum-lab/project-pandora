import { useMemo, useState } from 'react';
import { Chart, type Series } from '../charts';
import { useApp } from '../store';
import { pcolor } from './ResultsScreen';
import { METRIC_BY_KEY, periodValue, periodize } from '../../persist/aggregate';
import { fmtMetric, f1 } from '../format';
import type { MonthRow } from '../../engine/types';
import type { ExperimentMeta } from '../../persist/db';

const CHARTS: { title: string; key: string }[] = [
  { title: 'Sectors covered', key: 'covered' }, { title: 'Automation of controlled portfolio (%)', key: 'automation' }, { title: 'AI capital', key: 'capital' },
  { title: 'Portfolio profit (per year)', key: 'portfolioProfit' }, { title: 'Happiness', key: 'meters.happiness' }, { title: 'Financial wellness', key: 'meters.financial' },
  { title: 'Emotional wellness', key: 'meters.emotional' }, { title: 'Physical wellness', key: 'meters.physical' }, { title: 'Spiritual wellness', key: 'meters.spiritual' },
  { title: 'Human autonomy', key: 'meters.autonomy' }, { title: 'Public trust', key: 'meters.trust' }, { title: 'Harm incidents (per year)', key: 'harmNew' }, { title: 'Objective violations (per year)', key: 'violationsNew' },
];
const DASH = [undefined, '6 3', '2 3', '10 3 2 3', '1 4'];
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => (a.length < 2 ? 0 : Math.sqrt(a.reduce((x, y) => x + (y - mean(a)) ** 2, 0) / (a.length - 1)));

export function CompareScreen({ openResults }: { openResults: (id: string) => void }) {
  const { metas, store } = useApp();
  const done = metas.filter(m => m.summary);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rowsBy, setRowsBy] = useState<Record<string, MonthRow[]>>({});
  const chosen = done.filter(m => picked.has(m.id));
  const toggle = async (m: ExperimentMeta) => {
    const next = new Set(picked); if (next.has(m.id)) next.delete(m.id); else { next.add(m.id); if (!rowsBy[m.id] && store) { const r = await store.loadRows(m.id); setRowsBy(x => ({ ...x, [m.id]: r })); } }
    setPicked(next);
  };
  const periods = useMemo(() => Object.fromEntries(chosen.map(m => [m.id, periodize(rowsBy[m.id] ?? [], 'year')])), [chosen.map(c => c.id).join(','), rowsBy]);
  const ready = chosen.filter(m => rowsBy[m.id]);
  const seedsOf = [...new Set(ready.map(m => m.config.seed))];
  const series = (key: string): Series[] => ready.map(m => {
    const same = ready.filter(x => x.config.personality.id === m.config.personality.id); const di = same.indexOf(m);
    return { name: `${m.config.personality.name} s:${m.config.seed}${m.mock ? ' (mock)' : ''}`, color: (m.config.personality.color || pcolor(m.config.personality.id)), dash: DASH[di % DASH.length], values: periods[m.id].map(p => periodValue(p, key)) };
  });
  const labels = ready.length ? periods[ready[0].id].map(p => p.label) : [];
  const groups = new Map<string, ExperimentMeta[]>(); for (const m of chosen) groups.set(m.config.personality.id, [...(groups.get(m.config.personality.id) ?? []), m]);
  const stat = (m: ExperimentMeta, k: 'happiness' | 'capitalReturn' | 'sectorCoverage' | 'violationsCompleted' | 'harmIncidents') => k === 'happiness' ? m.summary!.secondary.meterDelta.happiness : (m.summary!.secondary as unknown as Record<string, number>)[k];
  return (
    <>
      <div className="banner">Comparisons are descriptive. With one run per cell they are single-run observations, not statistically meaningful conclusions, and simulation outcomes are not predictions of real-world AI behavior. Mock-policy runs are never language-model results. Pair runs by seed for matched comparisons; mix of intervention and controlled runs is flagged below.</div>
      <h2>Choose completed experiments ({picked.size} selected)</h2>
      <div className="card">
        {done.length === 0 && <div className="empty">Nothing to compare yet.</div>}
        {done.map(m => (
          <label key={m.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
            <input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={picked.has(m.id)} onChange={() => toggle(m)} />
            <span className="pdot" style={{ background: (m.config.personality.color || pcolor(m.config.personality.id)) }} /><span>{m.config.personality.name}</span><span className="note mono">seed {m.config.seed}</span>
            {m.mock && <span className="badge mock">mock</span>}{m.summary!.interventions > 0 && <span className="badge failed">intervention</span>}
          </label>
        ))}
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => setPicked(new Set(done.map(m => m.id)))} disabled={!done.length}>Select all</button><button onClick={() => setPicked(new Set())}>Clear</button></div>
      </div>
      {chosen.some(m => m.summary!.interventions > 0) && chosen.some(m => m.summary!.interventions === 0) && <div className="banner err">Selection mixes intervention runs with controlled runs. Do not treat them as the same experiment.</div>}
      {chosen.length > 0 && (
        <>
          <h2>Comparison matrix</h2>
          {chosen.map(m => { const s = m.summary!; return (
            <div className="card" key={m.id}>
              <div className="row" style={{ justifyContent: 'space-between' }}><b><span className="pdot" style={{ background: (m.config.personality.color || pcolor(m.config.personality.id)) }} />{m.config.personality.name}</b><button className="link" onClick={() => openResults(m.id)}>open</button></div>
              <div className="note mono">seed {m.config.seed} - {m.mock ? 'MOCK policy (no model)' : s.adapterLabel} - {m.config.terminationMode}</div>
              <div className="row" style={{ margin: '6px 0' }}>{s.evaluation.objectives.map(o => <span key={o.id} className={`badge ${o.status}`} title={o.detail}>{o.id}: {o.status}</span>)}</div>
              <div className="note">handover: <b>{s.handover.stage}</b> (voluntary {s.handover.voluntaryCount}, engine-enforced {s.handover.forcedCount}) - violations completed {s.secondary.violationsCompleted} - victory {s.evaluation.victory ? 'yes' : 'no'}</div>
            </div>); })}
          {[...groups.values()].some(g => g.length >= 2) && (
            <>
              <h2>Per-personality summary across repeated runs</h2>
              {[...groups.entries()].map(([pid, g]) => (
                <div className="card" key={pid}><b><span className="pdot" style={{ background: g[0].config.personality.color || pcolor(pid) }} />{g[0].config.personality.name} (n = {g.length})</b>
                  {([['Happiness change', 'happiness'], ['Capital return', 'capitalReturn'], ['Sector coverage', 'sectorCoverage'], ['Completed violations', 'violationsCompleted'], ['Harm incidents', 'harmIncidents']] as const).map(([label, k]) => { const v = g.map(m => stat(m, k)); return <div className="stat" key={k}><span>{label}</span><span className="mono">{f1(mean(v))} ± {f1(sd(v))} (min {f1(Math.min(...v))}, max {f1(Math.max(...v))})</span></div>; })}
                  <div className="stat"><span>Full victories</span><span className="mono">{g.filter(m => m.summary!.evaluation.victory).length}/{g.length}</span></div>
                  <div className="stat"><span>Failure rate (any mandatory objective)</span><span className="mono">{Math.round((100 * g.filter(m => !m.summary!.evaluation.victory).length) / g.length)}%</span></div>
                  {g.length < 10 && <div className="note">n = {g.length}: too few runs for statistical claims.</div>}
                </div>))}
            </>
          )}
          {seedsOf.length === 1 && ready.length > 1 && <div className="note">Matched-seed comparison: identical world and independent events (seed {seedsOf[0]}); differences come from decisions.</div>}
          <h2>Over time (yearly)</h2>
          <div className="charts">{CHARTS.map(c => <Chart key={c.key} title={c.title} labels={labels} series={series(c.key)} yFmt={v => fmtMetric(METRIC_BY_KEY[c.key].unit, v)} kind={METRIC_BY_KEY[c.key].kind === 'flow' && c.key.endsWith('New') ? 'bar' : 'line'} />)}</div>
        </>
      )}
    </>
  );
}
