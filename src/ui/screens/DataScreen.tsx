import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store';
import type { ExperimentMeta } from '../../persist/db';
import { periodize, type Granularity } from '../../persist/aggregate';
import { markdownReport, periodsToCsv, rollsToCsv, rowsToCsv, transcript } from '../../persist/exporters';
import { detectCaps, downloadBlob, fetchRelayFile, listRelay, pingRelay, publishToRelay, shareFile, type TransferCaps } from '../../persist/transfer';
import { bytes } from '../format';

type Kind = 'json' | 'csv-all' | 'csv-year' | 'csv-quarter' | 'csv-month' | 'md' | 'txt' | 'rolls';
const KINDS: { k: Kind; label: string }[] = [
  { k: 'json', label: 'Full experiment bundle (JSON, re-importable)' }, { k: 'md', label: 'Report (Markdown)' }, { k: 'txt', label: 'Transcript (plain text)' },
  { k: 'csv-year', label: 'Yearly metrics (CSV)' }, { k: 'csv-quarter', label: 'Quarterly metrics (CSV)' }, { k: 'csv-month', label: 'Monthly metrics (CSV)' },
  { k: 'csv-all', label: 'Month + quarter + year metrics (CSV)' }, { k: 'rolls', label: 'Probability rolls (CSV)' },
];

export function DataScreen() {
  const { store, metas, refresh } = useApp();
  const [id, setId] = useState<string>(''); const [kind, setKind] = useState<Kind>('json');
  const [msg, setMsg] = useState<string>(''); const [caps, setCaps] = useState<TransferCaps | null>(null);
  const [relay, setRelay] = useState<boolean | null>(null); const [relayFiles, setRelayFiles] = useState<{ name: string; size: number }[]>([]);
  const [est, setEst] = useState<{ usage?: number; quota?: number }>({}); const [persisted, setPersisted] = useState<boolean | null>(null);
  const [g, setG] = useState<Granularity>('quarter'); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [periodKeys, setPeriodKeys] = useState<{ key: string; label: string; start: number; end: number }[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const meta = metas.find(m => m.id === id) ?? metas[0];
  useEffect(() => { setCaps(detectCaps()); pingRelay().then(setRelay); store?.storageEstimate().then(setEst); navigator.storage?.persisted?.().then(setPersisted); }, [store, metas.length]);
  useEffect(() => { if (!store || !meta) return; store.loadRows(meta.id).then(rows => { const ps = periodize(rows, g).map(p => ({ key: p.key, label: p.label, start: p.startTurn, end: p.endTurn })); setPeriodKeys(ps); setFrom(ps[0]?.key ?? ''); setTo(ps[ps.length - 1]?.key ?? ''); }); }, [store, meta?.id, g]);
  const base = (m: ExperimentMeta) => `pandora-${m.config.personality.id}-${m.config.seed}${m.mock ? '-MOCK' : ''}`.replace(/[^\w-]/g, '_');

  const build = async (m: ExperimentMeta, k: Kind): Promise<{ name: string; text: string; type: string }> => {
    if (!store) throw new Error('storage unavailable');
    const b = base(m);
    if (k === 'json') return { name: `${b}.json`, text: JSON.stringify(await store.exportBundle(m.id)), type: 'application/json' };
    const rows = await store.loadRows(m.id);
    if (k.startsWith('csv-')) return { name: `${b}-${k.slice(4)}.csv`, text: rowsToCsv(rows, k === 'csv-all' ? 'all' : (k.slice(4) as Granularity)), type: 'text/csv' };
    const events = await store.loadEvents(m.id);
    if (k === 'md') return { name: `${b}-report.md`, text: markdownReport(m.summary!, rows, events), type: 'text/markdown' };
    if (k === 'rolls') return { name: `${b}-rolls.csv`, text: rollsToCsv(events), type: 'text/csv' };
    return { name: `${b}-transcript.txt`, text: transcript(events, `${m.name} - ${m.config.personality.name} - seed ${m.config.seed}${m.mock ? ' - MOCK POLICY' : ''}`), type: 'text/plain' };
  };
  const buildRange = async (m: ExperimentMeta) => {
    if (!store) throw new Error('storage unavailable');
    const a = periodKeys.findIndex(p => p.key === from), z = periodKeys.findIndex(p => p.key === to);
    if (a < 0 || z < a) throw new Error('choose a valid range (from must not be after to)');
    const rows = (await store.loadRows(m.id)).filter(r => r.turn >= periodKeys[a].start && r.turn <= periodKeys[z].end);
    const events = await store.loadEvents(m.id, periodKeys[a].start, periodKeys[z].end);
    const tag = `${from}_to_${to}`;
    return [{ name: `${base(m)}-${tag}.csv`, text: periodsToCsv(periodize(rows, g)), type: 'text/csv' }, { name: `${base(m)}-${tag}-transcript.txt`, text: transcript(events, `${m.name} ${from} to ${to}${m.mock ? ' - MOCK POLICY' : ''}`), type: 'text/plain' }];
  };
  const wrap = async (f: () => Promise<void>) => { try { setMsg(''); await f(); } catch (e) { setMsg((e as Error).message); } };

  const toDevice = (m: ExperimentMeta) => wrap(async () => { const f = await build(m, kind); downloadBlob(f.name, f.text, f.type); setMsg(`Saved ${f.name} (${bytes(f.text.length)}) to this device's downloads.`); });
  const share = (m: ExperimentMeta) => wrap(async () => { const f = await build(m, kind); const r = await shareFile(f.name, f.text, f.type); setMsg(r === 'shared' ? 'Sent to the share sheet.' : r === 'cancelled' ? 'Share cancelled.' : 'This browser cannot share files. Use Save, or the LAN relay below.'); });
  const publish = (m: ExperimentMeta) => wrap(async () => { const f = await build(m, kind); await publishToRelay(f.name, f.text); setRelayFiles(await listRelay()); setMsg(`Published ${f.name} to the LAN relay. Open the relay address on another device on this network to download it.`); });
  const range = (m: ExperimentMeta, how: 'save' | 'share' | 'relay') => wrap(async () => {
    const fs = await buildRange(m);
    for (const f of fs) { if (how === 'save') downloadBlob(f.name, f.text, f.type); else if (how === 'relay') await publishToRelay(f.name, f.text); else await shareFile(f.name, f.text, f.type); }
    setMsg(`${how === 'save' ? 'Saved' : how === 'relay' ? 'Published' : 'Shared'} ${fs.length} file(s) for ${from} to ${to}.`);
  });
  const importText = async (text: string) => { if (!store) return; const b = JSON.parse(text); if (metas.some(m => m.id === b.meta?.id)) b.meta.id = `${b.meta.id}-imported-${Date.now().toString(36)}`; await store.importBundle(b, b.meta.id); refresh(); setMsg(`Imported "${b.meta.name}" (${b.rows.length} months).`); };

  if (!meta && !store) return <div className="card empty">Local storage is initializing…</div>;
  return (
    <>
      <h2>Local storage</h2>
      <div className="card">
        <div className="stat"><span>Experiments stored in IndexedDB</span><span className="mono">{metas.length}</span></div>
        <div className="stat"><span>Browser storage used / quota</span><span className="mono">{bytes(est.usage)} / {bytes(est.quota)}</span></div>
        <div className="stat"><span>Persistent storage granted</span><span className="mono">{persisted === null ? 'unknown' : persisted ? 'yes' : 'no (browser may evict under pressure; export to keep a copy)'}</span></div>
        <div className="note">Every month of every experiment (and yearly world checkpoints, decisions, rolls and the append-only event history) is kept on this device. Nothing is uploaded anywhere.</div>
      </div>
      <h2>Export, save and send</h2>
      {!meta ? <div className="card empty">No experiments yet.</div> : (
        <div className="card">
          <label className="f"><span>EXPERIMENT</span><select value={meta.id} onChange={e => setId(e.target.value)}>{metas.map(m => <option key={m.id} value={m.id}>{m.name} - {m.config.personality.name} - {m.config.seed}{m.mock ? ' [MOCK]' : ''} ({m.status})</option>)}</select></label>
          <label className="f"><span>WHAT TO EXPORT</span><select value={kind} onChange={e => setKind(e.target.value as Kind)}>{KINDS.map(k => <option key={k.k} value={k.k} disabled={!meta.summary && k.k === 'md'}>{k.label}</option>)}</select></label>
          <div className="row">
            <button className="primary" onClick={() => toDevice(meta)}>Save to this device</button>
            <button onClick={() => share(meta)} disabled={!caps?.shareFiles}>Send via share sheet</button>
            <button onClick={() => publish(meta)} disabled={!relay}>Publish to LAN relay</button>
          </div>
          <details style={{ marginTop: 10 }}><summary>Export a specific range of months, quarters or years</summary>
            <div className="grid2" style={{ marginTop: 8 }}>
              <label className="f"><span>GRANULARITY</span><select value={g} onChange={e => setG(e.target.value as Granularity)}><option value="month">month</option><option value="quarter">quarter</option><option value="year">year</option></select></label>
              <label className="f"><span>FROM</span><select value={from} onChange={e => setFrom(e.target.value)}>{periodKeys.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
              <label className="f"><span>TO</span><select value={to} onChange={e => setTo(e.target.value)}>{periodKeys.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
            </div>
            <div className="row"><button onClick={() => range(meta, 'save')}>Save range</button><button onClick={() => range(meta, 'share')} disabled={!caps?.shareFiles}>Share range</button><button onClick={() => range(meta, 'relay')} disabled={!relay}>Publish range</button></div>
          </details>
          {msg && <div className="note" role="status" style={{ marginTop: 8 }}>{msg}</div>}
          <div className="row" style={{ marginTop: 10 }}><button className="danger" onClick={() => wrap(async () => { if (confirm(`Delete "${meta.name}" (${meta.config.personality.name}, seed ${meta.config.seed}) from this device? This cannot be undone.`)) { await store!.deleteExperiment(meta.id); refresh(); setId(''); } })}>Delete from device</button></div>
        </div>
      )}
      <h2>Transfer to another device</h2>
      <div className="card">
        <div className="stat"><span>OS share sheet (AirDrop / Nearby Share / Bluetooth, whatever the OS offers)</span><span className="mono">{caps?.shareFiles ? 'available' : caps?.share ? 'text only' : 'unavailable'}</span></div>
        <div className="stat"><span>Web Bluetooth API</span><span className="mono">{caps?.bluetooth ? 'present (GATT only)' : 'not supported here'}</span></div>
        <div className="stat"><span>Same-network relay</span><span className="mono">{relay === null ? 'checking' : relay ? 'connected' : 'not running'}</span></div>
        <div className="stat"><span>Secure context (needed for sharing)</span><span className="mono">{caps?.secure ? 'yes' : 'no'}</span></div>
        <div className="note">Browsers cannot push a file to another phone over Bluetooth on their own: Web Bluetooth only talks to GATT peripherals. The honest Bluetooth route is the operating system's share sheet, which offers Bluetooth, AirDrop or Nearby Share where your device supports them.</div>
        <div className="note" style={{ marginTop: 6 }}>For the same Wi-Fi network without cloud services, run <code>npm run build && npm run lan</code> on a computer. It prints a local address; open it on any device on the network. Publish reports from here and download or import them there, or the reverse.</div>
        {relay && (
          <div style={{ marginTop: 8 }}>
            <div className="row"><button onClick={() => wrap(async () => setRelayFiles(await listRelay()))}>Refresh relay files</button></div>
            {relayFiles.map(f => <div className="stat" key={f.name}><span>{f.name} ({bytes(f.size)})</span><span className="row"><button className="link" onClick={() => wrap(async () => downloadBlob(f.name, await fetchRelayFile(f.name)))}>download</button>{f.name.endsWith('.json') && <button className="link" onClick={() => wrap(async () => importText(await fetchRelayFile(f.name)))}>import</button>}</span></div>)}
          </div>
        )}
      </div>
      <h2>Import</h2>
      <div className="card"><div className="row"><button onClick={() => file.current?.click()}>Import experiment bundle (.json)</button></div>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) wrap(async () => importText(await f.text())); e.target.value = ''; }} /></div>
    </>
  );
}
