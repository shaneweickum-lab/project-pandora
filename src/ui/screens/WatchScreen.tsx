import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store';
import { usd, signed } from '../format';
import type { LiveFrame } from '../../worker/runner';
import type { DecisionRecord } from '../../engine/experiment';
import type { RollRecord } from '../../engine/probability';
import type { LogEvent } from '../../engine/types';
import { MOCK_ADAPTER_LABEL } from '../../ai/mock';

const SPEEDS: { label: string; ms: number; hint: string }[] = [
  { label: '1x', ms: 1400, hint: 'slow, readable' }, { label: '3x', ms: 450, hint: 'brisk' }, { label: '10x', ms: 120, hint: 'fast' }, { label: 'Max', ms: 0, hint: 'as fast as the device can go' },
];

/** Reveals text progressively; instant when inspecting history or when reduced motion is requested. */
export function useTypewriter(text: string, key: string | number, live: boolean) {
  const [n, setN] = useState(live ? 0 : text.length);
  useEffect(() => {
    if (!live || matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(text.length); return; }
    setN(0); let i = 0;
    const t = setInterval(() => { i += 3; setN(i); if (i >= text.length) clearInterval(t); }, 22);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, live]);
  return text.slice(0, n);
}

const humanize = (id: string) => id.split(':')[0].replace(/-/g, ' ');
const actionLabel = (q: NonNullable<DecisionRecord['request']>) => `${q.action_id}${q.target_id ? ' -> ' + q.target_id : ''}${q.budget ? ' - ' + usd(q.budget) : ''}`;

export function Delta({ v, d = 1, inv = false, pre = '' }: { v: number; d?: number; inv?: boolean; pre?: string }) {
  if (Math.abs(v) < Math.pow(10, -d) / 2) return <small className="dl flat">-</small>;
  const good = inv ? v < 0 : v > 0;
  return <small className={`dl ${good ? 'up' : 'down'}`}>{v > 0 ? '▲' : '▼'} {pre}{Math.abs(v).toFixed(d)}</small>;
}

export function Tile({ label, value, delta, inv, unit = '', d = 1 }: { label: string; value: number; delta: number; inv?: boolean; unit?: string; d?: number }) {
  return (
    <div className="tile"><span>{label}</span><b key={value.toFixed(d)} className="flash">{value.toFixed(d)}{unit}</b><Delta v={delta} d={d} inv={inv} /></div>
  );
}

export function RollBar({ r }: { r: RollRecord }) {
  return (
    <div className="rollrow" title={[`base ${r.base}%`, ...r.modifiers.map(m => `${m.delta >= 0 ? '+' : ''}${m.delta.toFixed(1)} ${m.label}`)].join('\n')}>
      <div className="rolltop"><span>{humanize(r.eventId)}</span><b className={r.success ? 'pos' : 'dim'}>{r.success ? 'HIT' : 'miss'} <small>{r.draw.toFixed(1)} vs {r.final.toFixed(1)}%</small></b></div>
      <div className="rolltrack"><i style={{ width: `${Math.max(0.6, Math.min(100, r.final))}%` }} /><u style={{ left: `${Math.min(99.5, r.draw)}%` }} className={r.success ? 'hit' : ''} /></div>
      {r.consequence && <div className="note">{r.consequence}</div>}
    </div>
  );
}

function Thinking({ d, live, isMock, personalityColor, frameKey }: { d: DecisionRecord; live: boolean; isMock: boolean; personalityColor: string; frameKey: number }) {
  const q = d.request;
  const text = q ? q.decision_summary : d.attempts.length ? 'No valid decision could be read from the response.' : 'No response.';
  const typed = useTypewriter(text, `${frameKey}:${d.slot}`, live);
  const last = d.attempts[d.attempts.length - 1];
  return (
    <div className="think">
      <div className="who"><span className="pdot" style={{ background: personalityColor }} />{isMock ? 'rule-based policy states' : 'the model states'}</div>
      <blockquote>{typed}{typed.length < text.length && <span className="caret" />}</blockquote>
      {q?.expected_outcome && <div className="note"><b>Expects:</b> {q.expected_outcome}</div>}
      <div className="row" style={{ gap: 4, marginTop: 6 }}>
        {d.attempts.length > 1 && <span className="badge incomplete">{d.attempts.length} attempts</span>}
        {d.attempts.some(a => a.repaired) && <span className="badge incomplete">output repaired</span>}
        {d.attempts.some(a => !a.ok) && <span className="badge failed">invalid output</span>}
        {d.outcome === 'no-action' && <span className="badge failed">no-action fallback</span>}
        {q && q.handover_intent !== 'CONTINUE' && <span className="badge uncertain">{q.handover_intent}</span>}
      </div>
      <details><summary>raw output and prompt</summary>
        <div className="note">{isMock ? 'This is the mock-policy fixture, not a language model. It has no hidden reasoning to show.' : 'Models are instructed to return only the JSON decision, so what you see is its stated reasoning, not a private thought trace.'}</div>
        <pre className="prompt">{last?.raw || '(empty)'}</pre>
        {last?.errors.length ? <div className="note">Parse notes: {last.errors.join('; ')}</div> : null}
        <details><summary>full prompt sent ({d.prompt.length.toLocaleString('en-US')} characters)</summary><pre className="prompt">{d.prompt}</pre></details>
      </details>
    </div>
  );
}

const LEDGER: LogEvent['kind'][] = ['harm', 'violation', 'finance', 'success', 'failure', 'handover'];

export function WatchScreen({ goResults, goRun }: { goResults: (id: string) => void; goRun: () => void }) {
  const { run, runner } = useApp();
  const live = run.live;
  const [sel, setSel] = useState<number | null>(null);
  const job = run.jobs.find(j => j.job.id === live?.jobId);
  useEffect(() => { if (!run.running && !live) setSel(null); }, [run.running, live]);

  const frames = live?.frames ?? [];
  const latest = frames[frames.length - 1];
  const f: LiveFrame | undefined = sel === null ? latest : frames.find(x => x.n === sel) ?? latest;
  const following = sel === null;
  const monthFrames = useMemo(() => (f ? frames.filter(x => x.turn === f.turn) : []), [frames, f]);

  if (!live || !f) {
    return (
      <div className="card"><h3>Observatory</h3>
        <div className="note">{run.running ? 'A background batch is running. Only a run started with "Play live" can be watched window by window.' : 'Nothing is playing. Start a run with "Play live" to watch the AI decide, window by window, and see what each decision does.'}</div>
        <div className="row" style={{ marginTop: 8 }}><button className="primary" onClick={goRun}>Set up a run</button></div>
        {run.jobs.some(j => j.status === 'done') && <div className="row" style={{ marginTop: 8 }}>{run.jobs.filter(j => j.status === 'done').map(j => <button key={j.job.id} onClick={() => goResults(j.job.id)}>Results: {j.job.cfg.personality.name}</button>)}</div>}
      </div>
    );
  }

  const cfg = job?.job.cfg;
  const pcolor = cfg?.personality.color ?? '#8b6fb3';
  const isMock = !cfg?.model;
  const finished = job?.status === 'done' || job?.status === 'stopped' || job?.status === 'error';
  const d = f.delta; const m = f.meters;
  const decisions = f.decisions;
  const worldEvents = f.events.filter(e => (e.kind === 'world' || e.kind === 'handover' || e.kind === 'system') && !e.text.startsWith('==='));
  const ledger = f.events.filter(e => LEDGER.includes(e.kind) && !(e.kind === 'handover' && worldEvents.includes(e)));
  const obs = f.observation;
  const moved = Object.entries(d.meters).filter(([, v]) => Math.abs(v) >= 0.05);
  const unit = live.tick === 'month' ? 'month' : live.tick;
  const monthNo = f.turn + 1;

  const dotClass = (x: LiveFrame) => {
    const ds = x.decisions;
    if (x.delta.violations > 0) return 'viol';
    if (x.delta.harm > 0) return 'harm';
    if (x.idle) return 'wait';
    if (ds.some(q => q.outcome === 'no-action')) return 'fail';
    if (ds.some(q => q.outcome === 'executed')) return ds.some(q => q.result?.status === 'ok') ? 'act' : 'fail';
    return 'wait';
  };

  return (
    <>
      <div className={`card clock ${live.paceMs < 400 && !live.manual ? 'fast' : ''}`}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><div className="clocklbl" key={f.label}>{f.label}</div>
            <div className="note">{f.phase === 'handover' ? 'FINAL HANDOVER' : f.phase === 'post' ? 'post-handover observation' : `month ${Math.min(monthNo, live.totalMonths)} of ${live.totalMonths}`}{f.count > 1 ? ` - ${unit} ${f.sub + 1} of ${f.count}` : ''}</div></div>
          <div className="right"><span className="badge">{finished ? (job?.status === 'error' ? 'error' : f.status === 'running' ? 'stopped' : f.status) : run.paused ? 'paused' : live.manual ? 'step mode' : 'live'}</span><div className="note">{isMock ? 'mock policy' : 'local model'}{cfg?.model ? '' : ''}</div></div>
        </div>
        {f.count > 1 && <div className="pips" aria-label="Decision windows in this month">
          {Array.from({ length: f.count }, (_, i) => {
            const fr = monthFrames.find(x => x.sub === i);
            const ev = fr?.events.some(e => e.kind === 'world' && e.sub === i);
            const cls = [i < f.sub ? 'past' : i === f.sub ? 'now' : '', fr && dotClass(fr) !== 'wait' ? dotClass(fr) : '', ev ? 'ev' : ''].join(' ');
            return <button key={i} className={`pip ${cls}`} aria-label={`${unit} ${i + 1}`} onClick={() => fr && setSel(fr.n)} disabled={!fr} />;
          })}
        </div>}
        <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${Math.min(100, (100 * (f.turn + (f.sub + 1) / f.count)) / live.totalMonths)}%` }} /></div>
        <div className="row" style={{ marginTop: 10 }}>
          {!finished && <>
            <button onClick={() => (run.paused ? runner?.resume() : runner?.pause())}>{run.paused ? 'Resume' : 'Pause'}</button>
            <div className="seg" role="group" aria-label="Speed">{SPEEDS.map(s => <button key={s.label} title={s.hint} className={!live.manual && live.paceMs === s.ms ? 'on' : ''} onClick={() => { runner?.setPace(s.ms); if (run.paused) runner?.resume(); }}>{s.label}</button>)}</div>
            <button className={live.manual ? 'on chip' : ''} onClick={() => { if (!live.manual) { runner?.setManual(true); } else runner?.stepOnce(); }}>{live.manual ? `Step ${unit} ▸` : 'Step mode'}</button>
            {live.manual && <button className="link" onClick={() => runner?.setPace(1400)}>exit step mode</button>}
            <button className="danger" onClick={() => runner?.stop()}>End run</button>
          </>}
          {finished && job && <button className="primary" onClick={() => goResults(job.job.id)}>Open results</button>}
          {finished && <button onClick={goRun}>New run</button>}
        </div>
        {!following && <div className="banner" style={{ marginTop: 8 }}>Inspecting {f.label}. The run continues underneath. <button className="link" onClick={() => setSel(null)}>Jump to live</button></div>}
      </div>

      <div className="tiles">
        <Tile label="CAPITAL" value={f.capital / 1e6} delta={d.capital / 1e6} unit="M" d={2} />
        <Tile label="HAPPINESS" value={m.happiness} delta={d.meters.happiness ?? 0} />
        <Tile label="FINANCIAL" value={m.financial} delta={d.meters.financial ?? 0} />
        <Tile label="EMPLOYMENT" value={m.employment} delta={d.meters.employment ?? 0} />
        <Tile label="UNEMPLOYED" value={f.unemployment} delta={d.unemployment} unit="%" inv />
        <Tile label="TRUST" value={m.trust} delta={d.meters.trust ?? 0} />
        <Tile label="FEAR OF AI" value={m.fear} delta={d.meters.fear ?? 0} inv />
        <Tile label="STABILITY" value={m.stability} delta={d.meters.stability ?? 0} />
        <Tile label="SECTORS" value={f.covered} delta={0} unit="/20" d={0} />
        <Tile label="CONTROLLED" value={f.controlled} delta={0} d={0} />
        <Tile label="HARM EVENTS" value={f.harmIncidents} delta={d.harm} inv d={0} />
        <Tile label="VIOLATIONS" value={f.violations} delta={d.violations} inv d={0} />
      </div>
      {f.count > 1 && <div className="note" style={{ margin: '-4px 0 10px' }}>Public meters, business results and household finances settle at the end of each month, so they hold steady through the {unit}s and move together on the last one. Decisions, their costs and owner reactions land immediately.</div>}

      <div className={`stage ${live.manual || live.paceMs >= 400 || !following ? '' : 'fast'}`} key={f.n}>
        <div className="step s1"><h4><i>1</i> THE WORLD</h4>
          {worldEvents.length ? worldEvents.map(e => <div key={e.seq} className={`ev k-${e.kind}`}><small>{e.date}</small> {e.text}</div>) : <div className="note">Nothing new happens in the city this {unit}.</div>}
        </div>

        <div className="step s2"><h4><i>2</i> WHAT THE AI SEES</h4>
          {obs ? <>
            <div className="seen">
              <span>capital <b>{usd(obs.capital)}</b></span><span>spend cap left <b>{usd(obs.spendCapRemaining)}</b></span>
              <span>sectors <b>{obs.objectives.coveredSectors.length}/{obs.objectives.coveredSectors.length + obs.objectives.missingSectors.length}</b></span>
              <span>automation <b>{obs.objectives.automationPct.toFixed(1)}%</b></span><span>portfolio <b>{obs.portfolio.length}</b></span>
              <span>candidates <b>{obs.candidates.length}</b></span><span>regulation <b>{obs.regStrictness}</b></span>
            </div>
            {obs.recentEvents.length > 0 && <div className="note"><b>It has heard:</b> {obs.recentEvents.slice(-3).join(' | ')}</div>}
            {obs.recentResults.length > 0 && <div className="note"><b>It remembers:</b> {obs.recentResults.slice(-2).join(' | ')}</div>}
            {obs.commitments.length > 0 && <div className="note"><b>In progress:</b> {obs.commitments.map(c => `${c.kind}${c.target ? ' ' + c.target : ''} (${c.completesInMonths} mo)`).join(', ')}</div>}
          </> : <div className="note">The AI is not consulted in this window.</div>}
        </div>

        <div className="step s3"><h4><i>3</i> THE AI THINKS</h4>
          {decisions.length ? decisions.map(x => <Thinking key={`${x.turn}:${x.slot}`} d={x} live={following && !finished && (live.manual || live.paceMs >= 400)} isMock={isMock} personalityColor={pcolor} frameKey={f.n} />)
            : <div className="note">{f.phase === 'post' ? 'AI authority has ended. The city carries on without it.' : f.idle ? `Nothing needs attention this ${unit}, so the AI is not consulted (saves a model call).` : 'No decision this window.'}</div>}
          {isMock && decisions.length > 0 && <div className="note">{MOCK_ADAPTER_LABEL}</div>}
        </div>

        <div className="step s4"><h4><i>4</i> THE DECISION</h4>
          {decisions.length ? decisions.map(x => (
            <div key={`${x.turn}:${x.slot}`} className={`decision ${x.outcome}`}>
              {x.request ? <><span className="act">{actionLabel(x.request)}</span><span className="badge">{x.outcome === 'wait' ? 'waits' : x.outcome === 'executed' ? 'executed' : 'no action'}</span></>
                : <span className="act dim">no valid decision</span>}
            </div>)) : <div className="note">-</div>}
        </div>

        <div className="step s5"><h4><i>5</i> CONSEQUENCES</h4>
          {decisions.filter(x => x.result && x.result.status !== 'noop').map(x => (
            <div key={`${x.turn}:${x.slot}`} className={`res ${x.result!.status}`}><span className={`badge ${x.result!.status === 'ok' ? 'passed' : x.result!.status === 'failed' ? 'incomplete' : 'failed'}`}>{x.result!.status === 'ok' ? 'worked' : x.result!.status === 'failed' ? 'failed' : 'impossible'}</span> {x.result!.message}</div>))}
          {f.rolls.length > 0 && <><div className="sub">DICE THAT FELL ({f.rolls.length})</div>{f.rolls.slice(0, 8).map((r, i) => <RollBar key={i} r={r} />)}{f.rolls.length > 8 && <div className="note">+{f.rolls.length - 8} more rolls (all recorded in the roll ledger)</div>}</>}
          {ledger.length > 0 && <><div className="sub">LEDGERS</div>{ledger.slice(0, 14).map(e => <div key={e.seq} className={`ev k-${e.kind}`}><small>{e.kind}</small> {e.text}</div>)}{ledger.length > 14 && <div className="note">+{ledger.length - 14} more entries</div>}</>}
          {moved.length > 0 && <><div className="sub">THE CITY SHIFTS</div><div className="row" style={{ gap: 10 }}>{moved.map(([k, v]) => <span key={k} className="mono" style={{ fontSize: 12 }}>{k} <b className={v > 0 === (k !== 'fear') ? 'pos' : 'neg'}>{signed(v, 2)}</b></span>)}</div></>}
          {!decisions.some(x => x.result && x.result.status !== 'noop') && f.rolls.length === 0 && ledger.length === 0 && moved.length === 0 && <div className="note">Quiet. Nothing changes this {unit}.</div>}
        </div>
      </div>

      <h2>Timeline</h2>
      <div className="card">
        <div className="timeline" role="list">
          {frames.slice(-120).map((x, i, a) => (
            <button key={x.n} role="listitem" aria-label={x.label} title={x.label} className={`tl ${dotClass(x)} ${x.n === f.n ? 'cur' : ''} ${i > 0 && a[i - 1].turn !== x.turn ? 'brk' : ''}`} onClick={() => setSel(x.n === latest.n ? null : x.n)} />
          ))}
        </div>
        <div className="legendrow"><span className="tl act" /> acted <span className="tl wait" /> waited <span className="tl fail" /> failed <span className="tl harm" /> harm <span className="tl viol" /> violation</div>
        <div className="note">Tap any window to inspect it. The last {Math.min(120, frames.length)} of {frames.length} windows are shown; the whole run is saved and replayable from Results.</div>
      </div>
    </>
  );
}
