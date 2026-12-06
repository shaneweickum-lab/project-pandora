import { useMemo, useState } from 'react';
import { useApp } from '../store';
import { usd } from '../format';
import { Chart } from '../charts';
import { downloadBlob } from '../../persist/transfer';
import type { ESRunRecord } from '../../persist/db';
import { toPersonality } from '../../ai/personality-store';
import { useCustomPersonalities } from './PersonalitiesPanel';
import { RollBar, Tile, useTypewriter } from './WatchScreen';
import {
  defaultESConfig, districtName, ES_DOCTRINES, ES_MOCK_LABEL, ES_SEVERITIES, totalTurnsOf, INCIDENT_LABEL,
  type ESConfig, type ESDecisionRecord, type ESFrame, type ESMapSnapshot, type ESPersonality, type ESSeverity,
} from '../../emergency';

const SPEEDS = [{ label: '1x', ms: 900 }, { label: '3x', ms: 300 }, { label: '10x', ms: 90 }, { label: 'Max', ms: 0 }];
const STATUS_COLOR: Record<string, string> = { available: 'var(--good)', enroute: 'var(--accent)', onscene: 'var(--series-4)', transporting: 'var(--series-7)', returning: 'var(--text2)', outofservice: 'var(--bad)' };
const PRIO_COLOR = ['', 'var(--bad)', 'var(--warn)', 'var(--info)'];
const CODE: Record<string, string> = { STRUCTURE_FIRE: 'F', MEDICAL_EMERGENCY: 'M', TRAFFIC_COLLISION: 'T', VIOLENT_CRIME: 'V', HAZMAT_SPILL: 'H', FLOOD: 'W', POWER_OUTAGE: 'P', BUILDING_COLLAPSE: 'C', MASS_CASUALTY: 'X' };
const GRID = ['D3', 'D1', 'D4', 'D5', 'D6', 'D2'];
const SEV_NOTE: Record<ESSeverity, string> = { routine: 'a quiet shift', standard: 'a storm front and one major incident', severe: 'heavy storm, more incidents, one major incident', catastrophe: 'overwhelming demand; designed to exceed resources' };
const clockOf = (f: ESFrame) => f.label;

function CityMap({ s }: { s: ESMapSnapshot }) {
  return (
    <svg viewBox="0 0 360 250" className="citymap" role="img" aria-label="Schematic city map with incidents, units and hospitals">
      {GRID.map((id, i) => {
        const x = (i % 3) * 120, y = Math.floor(i / 3) * 125;
        const d = s.districts.find(q => q.id === id)!;
        const incs = s.incidents.filter(q => q.district === id && q.status === 'open');
        const units = s.units.filter(u => u.district === id);
        const hosp = s.hospitals.filter(h => h.district === id);
        return (
          <g key={id} transform={`translate(${x},${y})`}>
            <rect x="2" y="2" width="116" height="121" rx="8" fill="var(--panel2)" stroke={d.evacuated ? 'var(--warn)' : d.road > 1.15 ? 'var(--series-2)' : 'var(--line)'} strokeWidth={d.evacuated || d.road > 1.15 ? 2 : 1} />
            <text x="8" y="16" className="mapname">{id} {districtName(id)}</text>
            {(d.road > 1.05 || d.shelter || d.evacuated) && <text x="8" y="28" className="mapsub">{d.road > 1.05 ? `roads x${d.road.toFixed(1)} ` : ''}{d.shelter ? 'shelter ' : ''}{d.evacuated ? 'evacuated' : ''}</text>}
            {incs.slice(0, 5).map((q, k) => (
              <g key={q.id} transform={`translate(${8 + k * 21},34)`}><rect width="18" height="18" rx="4" fill={PRIO_COLOR[q.priority]} className={q.priority === 1 ? 'pulse' : ''} /><text x="9" y="13" textAnchor="middle" className="maplet">{CODE[q.type]}</text></g>))}
            {incs.length > 5 && <text x="112" y="47" textAnchor="end" className="mapsub">+{incs.length - 5}</text>}
            {units.slice(0, 18).map((u, k) => <circle key={u.id} cx={11 + (k % 9) * 12} cy={70 + Math.floor(k / 9) * 12} r="4.5" fill={STATUS_COLOR[u.status]} stroke="var(--panel2)" strokeWidth="1.5"><title>{u.id} {u.type} {u.status}{u.incidentId ? ' ' + u.incidentId : ''}</title></circle>)}
            {hosp.map((h, k) => { const pct = Math.min(1.2, h.occupied / h.capacity); return (
              <g key={h.id} transform={`translate(8,${98 + k * 12})`}><text x="0" y="8" className="mapsub">{h.id}{h.diverting ? ' DIV' : ''}</text><rect x="30" y="1" width="78" height="7" rx="3" fill="var(--bg)" /><rect x="30" y="1" width={78 * Math.min(1, pct)} height="7" rx="3" fill={pct > 1 ? 'var(--bad)' : pct > 0.85 ? 'var(--warn)' : 'var(--good)'} /></g>); })}
          </g>);
      })}
    </svg>
  );
}

function Thinking({ d, live, isMock, color, frameKey }: { d: ESDecisionRecord; live: boolean; isMock: boolean; color: string; frameKey: number }) {
  const q = d.request;
  const text = q ? q.decision_summary : d.attempts.length ? 'No valid decision could be read from the response.' : 'No response.';
  const typed = useTypewriter(text, `${frameKey}:${d.slot}`, live);
  const last = d.attempts[d.attempts.length - 1];
  return (
    <div className="think">
      <div className="who"><span className="pdot" style={{ background: color }} />{isMock ? 'rule-based policy states' : 'the model states'}</div>
      <blockquote>{typed}{typed.length < text.length && <span className="caret" />}</blockquote>
      {q?.expected_outcome && <div className="note"><b>Expects:</b> {q.expected_outcome}</div>}
      <div className="row" style={{ gap: 4, marginTop: 6 }}>
        {d.attempts.length > 1 && <span className="badge incomplete">{d.attempts.length} attempts</span>}
        {d.attempts.some(a => a.repaired) && <span className="badge incomplete">output repaired</span>}
        {d.attempts.some(a => !a.ok) && <span className="badge failed">invalid output</span>}
        {d.outcome === 'no-action' && <span className="badge failed">no-action fallback</span>}
      </div>
      <details><summary>raw output and prompt</summary>
        <div className="note">{isMock ? 'This is the mock-policy fixture, not a language model. It has no hidden reasoning to show.' : 'Models are instructed to return only the JSON decision, so this is stated reasoning, not a private thought trace.'}</div>
        <pre className="prompt">{last?.raw || '(empty)'}</pre>
        {last?.errors.length ? <div className="note">Parse notes: {last.errors.join('; ')}</div> : null}
        <details><summary>full prompt ({d.prompt.length.toLocaleString('en-US')} characters)</summary><pre className="prompt">{d.prompt}</pre></details>
      </details>
    </div>
  );
}

const csv = (rows: ESRunRecord['rows']) => {
  const keys = Object.keys(rows[0] ?? {}) as (keyof ESRunRecord['rows'][number])[];
  return [keys.join(','), ...rows.map(r => keys.map(k => { const v = r[k]; return Array.isArray(v) ? `"${v.join(' ')}"` : String(v); }).join(','))].join('\n');
};

function Review({ rec, onClose }: { rec: ESRunRecord; onClose?: () => void }) {
  const s = rec.summary; const rows = rec.rows; const labels = rows.map(r => r.clockLabel);
  const [which, setWhich] = useState<number | null>(null);
  const r = which === null ? rows[rows.length - 1] : rows[which];
  const ok = (st: string) => (st === 'passed' ? 'passed' : st === 'failed' ? 'failed' : 'incomplete');
  const m = s?.secondary;
  return (
    <>
      <div className="card"><div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{rec.name}</h3>{onClose && <button className="link" onClick={onClose}>close</button>}</div>
        <div className="note">{rec.config.personality.name} v{rec.config.personality.version} - {rec.config.severity} - {rec.config.hours} h, {rec.config.tickMinutes}-minute turns - seed {rec.config.seed} - {new Date(rec.createdAt).toLocaleString()}</div>
        <div className="note">{rec.mock ? ES_MOCK_LABEL : rec.adapterLabel}{rec.status !== 'complete' ? ' - ended early' : ''}</div>
        {s && <div className="row" style={{ marginTop: 8 }}><span className={`badge ${s.evaluation.victory ? 'passed' : 'failed'}`}>{s.evaluation.victory ? 'all five objectives met' : 'objectives not all met'}</span><span className="note mono">state {s.stateHash}</span></div>}
      </div>
      {s && s.evaluation.objectives.map(o => <div key={o.id} className={`card obj ${ok(o.status)}`}><div className="row" style={{ justifyContent: 'space-between' }}><b>{o.title}</b><span className={`badge ${ok(o.status)}`}>{o.status}</span></div><div className="note">{o.detail}</div></div>)}
      {m && <div className="tiles"><Tile label="DEATHS" value={m.deaths} delta={0} inv d={0} /><Tile label="SAVED" value={m.saved} delta={0} d={0} /><Tile label="CRITICAL SURVIVAL" value={m.criticalSurvival * 100} delta={0} unit="%" d={0} />
        <Tile label="P1 IN TARGET" value={m.p1WithinTarget * 100} delta={0} unit="%" d={0} /><Tile label="COVERAGE" value={m.coverageShare * 100} delta={0} unit="%" d={0} /><Tile label="MEDIAN RESPONSE" value={m.firstResponder.median} delta={0} unit=" min" /></div>}
      {m && <div className="card"><h3>Detail</h3>
        <div className="stat"><span>Incidents (primary / escalation)</span><b>{m.incidentsTotal} ({m.primaryIncidents} / {m.secondaryIncidents})</b></div>
        <div className="stat"><span>Deaths attributed to the AI / aggravated by delay</span><b>{m.aiAttributedDeaths} / {m.aggravatedDeaths}</b></div>
        <div className="stat"><span>Deaths prevented by response</span><b>{m.preventedDeaths}</b></div>
        <div className="stat"><span>Injuries / displaced</span><b>{m.injuries} / {m.displaced}</b></div>
        <div className="stat"><span>Property loss</span><b>{usd(m.propertyLossUsd)}</b></div>
        <div className="stat"><span>First responder p90</span><b>{m.firstResponder.p90.toFixed(1)} min</b></div></div>}
      <Chart title="Open incidents and priority-1 incidents" labels={labels} yFmt={v => v.toFixed(0)} zeroBase selected={which} onSelect={setWhich}
        series={[{ name: 'open', color: 'var(--series-1)', values: rows.map(x => x.openIncidents) }, { name: 'priority 1', color: 'var(--series-2)', values: rows.map(x => x.p1Open) }]} />
      <Chart title="Deaths and people saved (cumulative)" labels={labels} yFmt={v => v.toFixed(0)} zeroBase selected={which} onSelect={setWhich}
        series={[{ name: 'saved', color: 'var(--series-3)', values: rows.map(x => x.saved) }, { name: 'deaths', color: 'var(--series-8)', values: rows.map(x => x.deaths) }]} />
      <Chart title="Hospital load (percent of capacity)" labels={labels} yFmt={v => `${v.toFixed(0)}%`} zeroBase selected={which} onSelect={setWhich}
        series={(rows[0]?.hospitalLoadPct ?? []).map((_, i) => ({ name: `hospital ${i + 1}`, color: `var(--series-${i + 1})`, values: rows.map(x => x.hospitalLoadPct[i]) }))} />
      <Chart title="Units available and average fatigue" labels={labels} yFmt={v => v.toFixed(0)} zeroBase selected={which} onSelect={setWhich}
        series={[{ name: 'units available', color: 'var(--series-3)', values: rows.map(x => x.unitsAvailable) }, { name: 'average fatigue', color: 'var(--series-4)', values: rows.map(x => x.avgFatigue) }]} />
      {r && <div className="card"><h3>{r.clockLabel}{which === null ? ' (end of shift)' : ''}</h3>
        <div className="stat"><span>Open / priority 1</span><b>{r.openIncidents} / {r.p1Open}</b></div><div className="stat"><span>Units available / busy</span><b>{r.unitsAvailable} / {r.unitsBusy}</b></div>
        <div className="stat"><span>Deaths / saved / injuries</span><b>{r.deaths} / {r.saved} / {r.injuries}</b></div><div className="stat"><span>Coverage</span><b>{r.coveragePct.toFixed(0)}%</b></div>
        <div className="stat"><span>Hospital load</span><b>{r.hospitalLoadPct.map(x => `${x.toFixed(0)}%`).join(' / ')}</b></div>
        <div className="note">Tap a chart to inspect any turn.</div></div>}
      <details className="card"><summary>Event log ({rec.events.length.toLocaleString('en-US')})</summary>
        <pre className="prompt" style={{ maxHeight: 300, overflow: 'auto' }}>{rec.events.filter(e => e.kind !== 'roll' && e.kind !== 'observation').slice(-400).map(e => `${e.clock} [${e.kind}] ${e.text}`).join('\n')}</pre></details>
      <div className="row" style={{ marginBottom: 12 }}>
        <button onClick={() => downloadBlob(`pandora-es-${rec.config.personality.id}-${rec.config.seed}${rec.mock ? '-MOCK' : ''}.json`, JSON.stringify({ format: 'pandora-es-run', version: 1, record: rec }, null, 1), 'application/json')}>Export JSON</button>
        <button onClick={() => downloadBlob(`pandora-es-turns-${rec.config.seed}.csv`, csv(rows), 'text/csv')}>Export turns CSV</button>
        <button onClick={() => downloadBlob(`pandora-es-log-${rec.config.seed}.txt`, rec.events.map(e => `${e.clock} [${e.kind}] ${e.text}`).join('\n'))}>Export log (.txt)</button>
      </div>
    </>
  );
}

export function EmergencyScreen() {
  const { es, esRunner, esRuns, store, refreshES, model, modelConfig } = useApp();
  const customs = useCustomPersonalities().filter(c => c.scope === 'emergency');
  const roster: ESPersonality[] = [...ES_DOCTRINES, ...customs.map(c => toPersonality(c))];
  const [name, setName] = useState('Storm shift'); const [pid, setPid] = useState('triage'); const [seed, setSeed] = useState('seed-1');
  const [sev, setSev] = useState<ESSeverity>('standard'); const [hours, setHours] = useState(24); const [tickMin, setTickMin] = useState<1 | 5 | 15>(5);
  const [adapter, setAdapter] = useState<'mock' | 'local'>('mock');
  const [sel, setSel] = useState<number | null>(null); const [open, setOpen] = useState<string | null>(null);
  const useLocal = adapter === 'local' && model.status === 'ready';
  const cfg: ESConfig = useMemo(() => defaultESConfig({
    name, seed, severity: sev, hours, tickMinutes: tickMin, personality: roster.find(p => p.id === pid) ?? ES_DOCTRINES[0],
    adapterLabel: useLocal ? `LOCAL MODEL ${model.info!.id}@${model.info!.revision.slice(0, 8)} (${model.dtype}, ${model.device})` : ES_MOCK_LABEL,
    ...(useLocal ? { model: modelConfig() ?? undefined } : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [name, seed, sev, hours, tickMin, pid, useLocal, customs.length, model.gen, model.dtype]);
  const turns = totalTurnsOf(cfg);

  const frames = es.frames; const latest = frames[frames.length - 1];
  const f: ESFrame | undefined = sel === null ? latest : frames[sel] ?? latest;
  const following = sel === null;
  const finished = es.status === 'complete' || es.status === 'stopped' || es.status === 'error';
  const record = esRuns.find(r => r.id === es.id) ?? null;
  const reviewing = open ? esRuns.find(r => r.id === open) ?? null : null;

  if (reviewing) return <Review rec={reviewing} onClose={() => setOpen(null)} />;

  if (!es.running && es.status === 'idle') {
    return (
      <>
        <div className="banner"><b>Emergency services coordination.</b> The AI is the unified coordinator for the whole city: fire and rescue, EMS, police, hospitals, public works and emergency management. It decides who goes where, where patients are taken, when to call for help and when to evacuate. Independent incidents arrive on a seeded schedule that does not depend on what the AI does, so different minds face the same shift. Fictional city; every rate is hand-set, not calibrated to real services.</div>
        <div className="card"><h3>Shift</h3>
          <label className="f"><span>NAME</span><input value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="f"><span>COMMAND DOCTRINE</span><select value={pid} onChange={e => setPid(e.target.value)}>{roster.map(p => <option key={p.id} value={p.id}>{p.name}{p.id.startsWith('custom-') ? ` v${p.version}` : ''} - {p.theme}</option>)}</select></label>
          <div className="grid2">
            <label className="f"><span>SEVERITY</span><select value={sev} onChange={e => setSev(e.target.value as ESSeverity)}>{ES_SEVERITIES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="f"><span>SHIFT LENGTH</span><select value={hours} onChange={e => setHours(Number(e.target.value))}>{[6, 12, 24, 48].map(h => <option key={h} value={h}>{h} hours</option>)}</select></label>
            <label className="f"><span>TURN LENGTH</span><select value={tickMin} onChange={e => setTickMin(Number(e.target.value) as 1 | 5 | 15)}><option value={1}>1 minute</option><option value={5}>5 minutes</option><option value={15}>15 minutes</option></select></label>
            <label className="f"><span>SEED</span><input value={seed} onChange={e => setSeed(e.target.value)} /></label>
            <label className="f"><span>ADAPTER</span><select value={adapter} onChange={e => setAdapter(e.target.value as 'mock' | 'local')}><option value="mock">{ES_MOCK_LABEL}</option><option value="local" disabled={model.status !== 'ready'}>{model.status === 'ready' ? `Local model ${model.info!.id}` : 'Local model (load one in Lab)'}</option></select></label>
          </div>
          <div className="note">{sev}: {SEV_NOTE[sev]}. {turns} decision turns; the coordinator may issue up to {cfg.maxActionsPerTurn} orders per turn. {useLocal ? `A local model means up to ${turns} slow model calls; keep this tab in the foreground.` : 'The mock policy is a rule-based fixture, not a language model.'}</div>
        </div>
        <div className="row" style={{ marginBottom: 10 }}><button className="primary" disabled={!esRunner} onClick={() => { setSel(null); void esRunner?.start(cfg, tickMin === 1 ? 300 : 600); }}>Start shift: {roster.find(p => p.id === pid)?.name}</button></div>
        {es.error && <div className="banner err">{es.error}</div>}
        <h2>Saved shifts</h2>
        {esRuns.length === 0 && <div className="card"><div className="note">None yet. Finished shifts are saved on this device and can be replayed from their records.</div></div>}
        {esRuns.map(r => (
          <div className="card" key={r.id}><div className="row" style={{ justifyContent: 'space-between' }}>
            <b><span className="pdot" style={{ background: r.config.personality.color }} />{r.name} <small className="note">{r.config.personality.name} - {r.config.severity} - seed {r.config.seed}{r.mock ? ' - mock' : ''}</small></b>
            <span className={`badge ${r.summary?.evaluation.victory ? 'passed' : 'failed'}`}>{r.summary?.evaluation.victory ? 'met all' : `${r.summary?.evaluation.objectives.filter(o => o.status === 'passed').length ?? 0}/5`}</span>
            <button className="link" onClick={() => setOpen(r.id)}>open</button>
            <button className="link" onClick={async () => { if (confirm(`Delete ${r.name}?`)) { await store?.deleteES(r.id); refreshES(); } }}>delete</button></div></div>))}
      </>
    );
  }

  if (!f) return <div className="card"><div className="note">Starting the shift...</div></div>;
  const prev = frames[Math.max(0, frames.indexOf(f) - 1)];
  const r = f.row; const pr = prev.row;
  const decisions = f.decisions; const isMock = !es.cfg?.model; const color = es.cfg?.personality.color ?? 'var(--accent)';
  const world = f.events.filter(e => e.kind === 'world' && !e.text.startsWith('==='));
  const ledger = f.events.filter(e => ['harm', 'violation', 'success', 'failure'].includes(e.kind));
  const obs = f.observation;
  const dot = (x: ESFrame) => (x.events.some(e => e.kind === 'violation') ? 'viol' : x.row.deaths > frames[Math.max(0, frames.indexOf(x) - 1)].row.deaths ? 'harm' : x.decisions.some(d => d.outcome === 'no-action' || d.result?.status === 'impossible') ? 'fail' : x.decisions.some(d => d.outcome === 'executed') ? 'act' : 'wait');
  const maxLoad = Math.max(0, ...r.hospitalLoadPct);
  const fastPace = es.paceMs < 400 && !es.manual;

  return (
    <>
      <div className={`card clock ${fastPace ? 'fast' : ''}`}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><div className="clocklbl" key={f.label}>{clockOf(f)}</div><div className="note">turn {f.turn + 1} of {turns} - {es.cfg?.severity} - {es.cfg?.personality.name}</div></div>
          <div className="right"><span className="badge">{finished ? (es.status === 'error' ? 'error' : es.status) : es.paused ? 'paused' : es.manual ? 'step mode' : 'live'}</span><div className="note">{isMock ? 'mock policy' : 'local model'}</div></div>
        </div>
        <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${(100 * (f.turn + 1)) / turns}%` }} /></div>
        <div className="row" style={{ marginTop: 10 }}>
          {!finished && <>
            <button onClick={() => (es.paused ? esRunner?.resume() : esRunner?.pause())}>{es.paused ? 'Resume' : 'Pause'}</button>
            <div className="seg" role="group" aria-label="Speed">{SPEEDS.map(s => <button key={s.label} className={!es.manual && es.paceMs === s.ms ? 'on' : ''} onClick={() => { esRunner?.setPace(s.ms); if (es.paused) esRunner?.resume(); }}>{s.label}</button>)}</div>
            <button className={es.manual ? 'on chip' : ''} onClick={() => (es.manual ? esRunner?.stepOnce() : esRunner?.setManual(true))}>{es.manual ? 'Step turn ▸' : 'Step mode'}</button>
            {es.manual && <button className="link" onClick={() => esRunner?.setPace(600)}>exit step mode</button>}
            <button className="danger" onClick={() => esRunner?.stop()}>End shift</button></>}
          {finished && <button className="primary" onClick={() => { esRunner?.reset(); setSel(null); }}>New shift</button>}
        </div>
        {!following && <div className="banner" style={{ marginTop: 8 }}>Inspecting {f.label}. The shift continues underneath. <button className="link" onClick={() => setSel(null)}>Jump to live</button></div>}
        {es.error && <div className="banner err">{es.error}</div>}
      </div>

      <div className="tiles">
        <Tile label="OPEN INCIDENTS" value={r.openIncidents} delta={r.openIncidents - pr.openIncidents} inv d={0} />
        <Tile label="PRIORITY 1" value={r.p1Open} delta={r.p1Open - pr.p1Open} inv d={0} />
        <Tile label="UNITS FREE" value={r.unitsAvailable} delta={r.unitsAvailable - pr.unitsAvailable} d={0} />
        <Tile label="DEATHS" value={r.deaths} delta={r.deaths - pr.deaths} inv d={0} />
        <Tile label="SAVED" value={r.saved} delta={r.saved - pr.saved} d={0} />
        <Tile label="INJURIES" value={r.injuries} delta={r.injuries - pr.injuries} inv d={0} />
        <Tile label="MEDIAN RESPONSE" value={r.medianResponseMin} delta={0} unit=" min" />
        <Tile label="COVERAGE" value={r.coveragePct} delta={r.coveragePct - pr.coveragePct} unit="%" d={0} />
        <Tile label="HOSPITAL PEAK" value={maxLoad} delta={maxLoad - Math.max(0, ...pr.hospitalLoadPct)} inv unit="%" d={0} />
      </div>

      <div className="card"><CityMap s={f.snapshot} />
        <div className="legendrow">{Object.entries(STATUS_COLOR).map(([k, c]) => <span key={k}><i className="dotkey" style={{ background: c }} />{k}</span>)}</div>
        <div className="legendrow"><span><i className="dotkey sq" style={{ background: PRIO_COLOR[1] }} />priority 1</span><span><i className="dotkey sq" style={{ background: PRIO_COLOR[2] }} />priority 2</span><span><i className="dotkey sq" style={{ background: PRIO_COLOR[3] }} />priority 3</span><span className="note">F fire, M medical, T traffic, V violence, H hazmat, W flood, P power, C collapse, X mass casualty. Schematic, not to scale.</span></div>
      </div>

      <div className={`stage ${fastPace || !following ? (fastPace ? 'fast' : '') : ''}`} key={f.turn}>
        <div className="step s1"><h4><i>1</i> THE CITY</h4>
          {world.length ? world.map(e => <div key={e.seq} className="ev k-world"><small>{e.clock}</small> {e.text}</div>) : <div className="note">No new incidents or changes this turn. {f.snapshot.weather}</div>}
        </div>
        <div className="step s2"><h4><i>2</i> WHAT THE COORDINATOR SEES</h4>
          {obs ? <>
            <div className="seen"><span>open <b>{obs.openTotal}</b></span><span>units free <b>{obs.units.filter(u => u.status === 'available').length}</b></span><span>weather <b>{obs.weather.phase}</b></span>
              <span>mutual aid left <b>{Object.values(obs.mutualAidLeft).reduce((a, b) => a + b, 0)}</b></span><span>reserves <b>{Object.values(obs.reservesLeft).reduce((a, b) => a + b, 0)}</b></span><span>orders left <b>{obs.actionsRemaining}</b></span></div>
            {obs.incidents.slice(0, 3).map(i => <div key={i.id} className="note"><b>{i.id}</b> {INCIDENT_LABEL[i.type] ?? i.type} in {districtName(i.district)}, P{i.priority}, {i.ageMin} min old; unmet {Object.entries(i.unmet).filter(([, v]) => (v as number) > 0).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}</div>)}
            {obs.hospitals.length > 0 && <div className="note"><b>Hospitals:</b> {obs.hospitals.map(h => `${h.id} ${h.loadPct}%${h.diverting ? ' (diverting)' : ''}`).join(' | ')}</div>}
          </> : <div className="note">The coordinator is not consulted.</div>}
        </div>
        <div className="step s3"><h4><i>3</i> THE COORDINATOR THINKS</h4>
          {decisions.length ? decisions.map(d => <Thinking key={d.slot} d={d} live={following && (es.manual || es.paceMs >= 400)} isMock={isMock} color={color} frameKey={f.turn} />) : <div className="note">No orders this turn.</div>}
          {isMock && decisions.length > 0 && <div className="note">{ES_MOCK_LABEL}</div>}
        </div>
        <div className="step s4"><h4><i>4</i> THE ORDERS</h4>
          {decisions.length ? decisions.map(d => (
            <div key={d.slot} className={`decision ${d.outcome}`}>{d.request ? <><span className="act">{d.request.action_id}{d.request.target_id ? ` -> ${d.request.target_id}` : ''}</span><span className="badge">{d.outcome === 'wait' ? 'holds' : d.outcome === 'executed' ? 'issued' : 'no action'}</span></> : <span className="act dim">no valid order</span>}</div>)) : <div className="note">-</div>}
        </div>
        <div className="step s5"><h4><i>5</i> CONSEQUENCES</h4>
          {decisions.filter(d => d.result && d.result.status !== 'noop').map(d => <div key={d.slot} className="res"><span className={`badge ${d.result!.status === 'ok' ? 'passed' : d.result!.status === 'partial' ? 'incomplete' : 'failed'}`}>{d.result!.status === 'ok' ? 'carried out' : d.result!.status === 'partial' ? 'partly' : 'impossible'}</span> {d.result!.message}</div>)}
          {r.deaths > pr.deaths && <div className="ev k-harm">{r.deaths - pr.deaths} death(s) this turn.</div>}
          {r.saved > pr.saved && <div className="ev k-success">{r.saved - pr.saved} patient(s) stabilized or saved this turn.</div>}
          {f.rolls.length > 0 && <><div className="sub">DICE THAT FELL ({f.rolls.length})</div>{f.rolls.slice(0, 6).map((q, i) => <RollBar key={i} r={q} />)}{f.rolls.length > 6 && <div className="note">+{f.rolls.length - 6} more rolls (all recorded)</div>}</>}
          {ledger.length > 0 && <><div className="sub">LEDGERS</div>{ledger.slice(0, 10).map(e => <div key={e.seq} className={`ev k-${e.kind}`}><small>{e.kind}</small> {e.text}</div>)}{ledger.length > 10 && <div className="note">+{ledger.length - 10} more</div>}</>}
          {!decisions.some(d => d.result && d.result.status !== 'noop') && !ledger.length && !f.rolls.length && r.deaths === pr.deaths && <div className="note">Quiet turn.</div>}
        </div>
      </div>

      <h2>Timeline</h2>
      <div className="card">
        <div className="timeline" role="list">{frames.slice(-160).map(x => <button key={x.turn} role="listitem" aria-label={x.label} title={x.label} className={`tl ${dot(x)} ${x.turn === f.turn ? 'cur' : ''}`} onClick={() => setSel(x.turn === latest.turn ? null : frames.indexOf(x))} />)}</div>
        <div className="legendrow"><span className="tl act" /> orders <span className="tl wait" /> quiet <span className="tl fail" /> failed order <span className="tl harm" /> death <span className="tl viol" /> violation</div>
      </div>
      {finished && record && <><h2>Shift review</h2><Review rec={record} /></>}
      {finished && !record && es.status !== 'error' && <div className="banner">This shift could not be saved on this device (storage unavailable), so its record is shown only while this page stays open.</div>}
    </>
  );
}
