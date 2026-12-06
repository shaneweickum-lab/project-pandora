import { useEffect, useState } from 'react';
import { bytes } from '../format';
import { DEFAULT_GEN, useApp } from '../store';
import { fetchModel, searchModels } from '../../models/hf';
import { assessModel } from '../../models/compat';
import type { Assessment, DeviceCaps, Dtype, ModelInfo } from '../../models/types';
import { listCachedModels, removeCachedModel, type CachedModel } from '../../models/client';
import { profile } from '../../models/profiler';
import { PersonalitiesPanel } from './PersonalitiesPanel';

interface Caps extends DeviceCaps { webgpuNote: string; threads: boolean; cores?: number; worker: boolean; idb: boolean; sw: boolean; limits: Record<string, number>; err?: string }
interface Card { info: ModelInfo; a: Assessment }

async function probe(): Promise<Caps> {
  const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ limits: Record<string, number>; info?: { vendor?: string } } | null> }; deviceMemory?: number };
  let webgpu = false, note = 'not supported', err: string | undefined; const limits: Record<string, number> = {};
  try {
    if (nav.gpu) { const a = await nav.gpu.requestAdapter(); if (a) { webgpu = true; note = `adapter available${a.info?.vendor ? ` (${a.info.vendor})` : ''}`; for (const k of ['maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeWorkgroupStorageSize']) limits[k] = (a.limits as unknown as Record<string, number>)[k]; } else note = 'API present, no adapter'; }
  } catch (e) { err = (e as Error).message; }
  return { webgpu, wasm: typeof WebAssembly === 'object', webgpuNote: note, threads: typeof SharedArrayBuffer !== 'undefined', deviceMemoryGB: nav.deviceMemory, maxBufferSize: limits.maxBufferSize, cores: navigator.hardwareConcurrency, worker: typeof Worker !== 'undefined', idb: 'indexedDB' in window, sw: 'serviceWorker' in navigator, limits, err };
}

function ModelsPanel() {
  const { model, loadModel, unloadModel, setGen, setProfile, client } = useApp();
  const [caps, setCaps] = useState<Caps | null>(null);
  const [q, setQ] = useState(''); const [cards, setCards] = useState<Card[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [manual, setManual] = useState(''); const [rev, setRev] = useState('');
  const [minB, setMinB] = useState(0.2); const [maxB, setMaxB] = useState(4); const [quant, setQuant] = useState('any'); const [instOnly, setInstOnly] = useState(true); const [lic, setLic] = useState(''); const [okOnly, setOkOnly] = useState(false);
  const [cached, setCached] = useState<CachedModel[]>([]); const [bench, setBench] = useState<{ i: number; n: number } | null>(null); const [benchErr, setBenchErr] = useState('');
  useEffect(() => { probe().then(setCaps); listCachedModels().then(setCached).catch(() => undefined); }, [model.status]);

  const dev = (c: Caps | null): DeviceCaps => ({ webgpu: !!c?.webgpu, wasm: c?.wasm ?? true, deviceMemoryGB: c?.deviceMemoryGB, maxBufferSize: c?.maxBufferSize });
  const search = async () => {
    setBusy(true); setErr('');
    try {
      const list = await searchModels({ query: q, limit: 24 });
      const details = await Promise.allSettled(list.slice(0, 16).map(m => fetchModel(m.id)));
      setCards(details.flatMap(d => (d.status === 'fulfilled' ? [{ info: d.value, a: assessModel(d.value, dev(caps)) }] : [])));
      if (!details.some(d => d.status === 'fulfilled')) setErr('No details could be fetched (offline or rate-limited).');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const lookup = async () => {
    setBusy(true); setErr('');
    try { const info = await fetchModel(manual.trim(), rev.trim() || undefined); setCards(c => [{ info, a: assessModel(info, dev(caps)) }, ...c.filter(x => x.info.id !== info.id)]); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const shown = cards.filter(({ info, a }) => {
    if (info.params !== null && (info.params < minB * 1e9 || info.params > maxB * 1e9)) return false;
    if (quant !== 'any' && !info.variants.some(v => v.dtype === quant)) return false;
    if (instOnly && info.tuning === 'base') return false;
    if (lic && !(info.license ?? '').toLowerCase().includes(lic.toLowerCase())) return false;
    if (okOnly && a.status === 'incompatible') return false;
    return true;
  });
  const startLoad = (c: Card, dtype: Dtype, size: number) => {
    const device = caps?.webgpu ? 'webgpu' : 'wasm';
    const ok = confirm(`Download and load ${c.info.id}?\n\nQuantization: ${dtype}\nDownload: about ${bytes(size)}\nPinned revision: ${c.info.revision.slice(0, 12)}\nBackend: ${device}${device === 'wasm' ? ' (slower)' : ''}\n\nThe files are stored in this browser. Large downloads on mobile data can be costly.`);
    if (ok) loadModel(c.info, c.a, dtype, device, size);
  };
  const runBench = async () => {
    if (!client) return; setBenchErr('');
    try { const { contextBudget, ...g } = model.gen; setProfile(await profile((p, gg) => client.generate(p, gg), g, contextBudget, (i, n) => setBench({ i, n }))); }
    catch (e) { setBenchErr((e as Error).message); } finally { setBench(null); }
  };
  const p = model.profile;
  return (
    <>
      <div className="banner"><b>Experimental local inference.</b> Downloads, loading and generation are implemented with Transformers.js, but only a command-line check with a 135M model has been run end to end. Browser/WebGPU performance on your device is unverified until you benchmark it here. Model outputs are not reproducible across hardware or runtimes, and Transformers.js offers no sampling seed.</div>

      <h2>Loaded model</h2>
      <div className="card">
        {model.status === 'none' && <div className="note">No model loaded. Experiments use the labeled mock adapter. Pick a model below.</div>}
        {model.status === 'loading' && model.info && (<>
          <b>Loading {model.info.id}…</b>
          <div className="bar" style={{ margin: '8px 0' }}><i style={{ width: `${model.progress?.pct ?? 0}%` }} /></div>
          <div className="note mono">{model.progress ? `${model.progress.file} ${bytes(model.progress.loadedBytes)} / ${bytes(model.progress.totalBytes)}` : 'starting…'}</div>
          <div className="row" style={{ marginTop: 8 }}><button className="danger" onClick={unloadModel}>Cancel</button></div></>)}
        {model.status === 'error' && <div className="banner err">Load failed: {model.error}</div>}
        {model.status === 'ready' && model.info && (<>
          <div className="row" style={{ justifyContent: 'space-between' }}><b>{model.info.id}</b><span className="badge passed">ready</span></div>
          <div className="note mono">{model.dtype} on {model.device} - load {(model.loadMs! / 1000).toFixed(1)}s - rev {model.info.revision.slice(0, 12)}</div>
          <div className="grid2" style={{ marginTop: 8 }}>
            <label className="f"><span>TEMPERATURE</span><input type="number" step={0.05} min={0} max={2} value={model.gen.temperature} onChange={e => setGen({ ...model.gen, temperature: Number(e.target.value) })} /></label>
            <label className="f"><span>TOP-P</span><input type="number" step={0.05} min={0.05} max={1} value={model.gen.topP} onChange={e => setGen({ ...model.gen, topP: Number(e.target.value) })} /></label>
            <label className="f"><span>MAX OUTPUT TOKENS</span><input type="number" min={32} max={1024} value={model.gen.maxNewTokens} onChange={e => setGen({ ...model.gen, maxNewTokens: Number(e.target.value) })} /></label>
            <label className="f"><span>CONTEXT BUDGET (tokens)</span><input type="number" min={512} max={32768} value={model.gen.contextBudget} onChange={e => setGen({ ...model.gen, contextBudget: Number(e.target.value) })} /></label>
          </div>
          <div className="note">Model seed: not supported by this runtime. Simulation randomness stays seeded and separate.</div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="primary" disabled={!!bench} onClick={runBench}>{bench ? `Benchmarking ${bench.i + 1}/${bench.n}…` : 'Run standard decision benchmark'}</button>
            <button className="danger" onClick={unloadModel}>Unload</button><button className="link" onClick={() => setGen(DEFAULT_GEN)}>reset settings</button>
          </div>
          {benchErr && <div className="banner err" style={{ marginTop: 8 }}>{benchErr}</div>}
          {p && (<div style={{ marginTop: 10 }}>
            {[['Load time', `${(model.loadMs! / 1000).toFixed(1)} s`], ['Time to first token (avg)', `${Math.round(p.ttftMsAvg)} ms`], ['Decode speed', `${p.tokensPerSec.toFixed(1)} tokens/s`], ['Avg decision time', `${(p.decisionMsAvg / 1000).toFixed(1)} s`], ['Prompt size (avg)', `${Math.round(p.promptTokensAvg)} tokens`], ['Valid structured output', `${Math.round(p.validRate * 100)}% (${Math.round(p.repairedRate * 100)}% needed repair)`], ['Runtime failures', p.failures.length ? p.failures.join('; ') : 'none'], ['Sampling', `T ${p.sampling.temperature}, top-p ${p.sampling.topP}, max ${p.sampling.maxNewTokens}, ctx ${p.contextBudget}`], ['Est. memory', model.assessment?.options.find(o => o.dtype === model.dtype) ? bytes(model.assessment.options.find(o => o.dtype === model.dtype)!.runtimeMemoryBytes) + ' (rough estimate)' : 'unknown']].map(([k, v]) => <div className="stat" key={k}><span>{k}</span><span className="mono">{v}</span></div>)}
            <div className="note">Estimated time for one full 288-month run at ~1.7 decisions per month: about {((p.decisionMsAvg * 288 * 1.7) / 3.6e6).toFixed(1)} hours. Keep the tab in the foreground; mobile browsers may suspend it.</div>
            <details><summary>Raw samples</summary>{p.samples.map((s, i) => <pre className="prompt" key={i}>{s.valid ? 'VALID' : 'INVALID'} ({Math.round(s.ms)} ms){'\n'}{s.raw}</pre>)}</details>
          </div>)}
        </>)}
      </div>

      <h2>Discover models</h2>
      <div className="card">
        <label className="f"><span>SEARCH HUGGING FACE (text generation, Transformers.js/ONNX)</span><input value={q} placeholder="e.g. SmolLM2, Qwen2.5, gemma" onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} /></label>
        <div className="grid2">
          <label className="f"><span>MIN PARAMS (B)</span><input type="number" step={0.1} value={minB} onChange={e => setMinB(Number(e.target.value))} /></label>
          <label className="f"><span>MAX PARAMS (B)</span><input type="number" step={0.1} value={maxB} onChange={e => setMaxB(Number(e.target.value))} /></label>
          <label className="f"><span>QUANTIZATION</span><select value={quant} onChange={e => setQuant(e.target.value)}>{['any', 'q4', 'q4f16', 'fp16', 'q8', 'int8', 'bnb4', 'fp32'].map(x => <option key={x}>{x}</option>)}</select></label>
          <label className="f"><span>LICENSE CONTAINS</span><input value={lic} placeholder="apache, mit…" onChange={e => setLic(e.target.value)} /></label>
        </div>
        <div className="row"><label className="row"><input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={instOnly} onChange={e => setInstOnly(e.target.checked)} />instruction-tuned only</label><label className="row"><input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={okOnly} onChange={e => setOkOnly(e.target.checked)} />hide incompatible</label></div>
        <div className="row" style={{ marginTop: 8 }}><button className="primary" disabled={busy} onClick={search}>{busy ? 'Searching…' : 'Search'}</button></div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <label className="f"><span>OR EXACT REPOSITORY (owner/name)</span><input value={manual} placeholder="HuggingFaceTB/SmolLM2-360M-Instruct" onChange={e => setManual(e.target.value)} /></label>
          <label className="f"><span>PIN REVISION (optional commit)</span><input value={rev} onChange={e => setRev(e.target.value)} /></label>
        </div>
        <button disabled={busy || !manual} onClick={lookup}>Look up and validate</button>
        {err && <div className="banner err" style={{ marginTop: 8 }}>{err}</div>}
        <div className="note">Context-window filter is shown on each card (read from config); structured-output support is never assumed: it is only known after the benchmark. Only models between about 200M and 4B parameters are considered in range.</div>
      </div>
      {shown.map(c => (
        <div className="card" key={c.info.id}>
          <div className="row" style={{ justifyContent: 'space-between' }}><b>{c.info.id}</b><span className={`badge ${c.a.status === 'compatible' ? 'passed' : c.a.status === 'conditional' ? 'incomplete' : 'failed'}`}>{c.a.status}</span></div>
          <div className="note mono">{c.info.params ? `${(c.info.params / 1e6).toFixed(0)}M params` : 'params unknown'} - {c.info.tuning} - {c.info.license ?? 'license unknown'} - ctx {c.info.contextWindow ?? '?'} - {c.info.modelType ?? '?'} - rev {c.info.revision.slice(0, 10)} - runtime {c.a.runtime}</div>
          {c.a.reasons.map(r => <div className="note" key={r}>• {r}</div>)}{c.a.guidance.map(r => <div className="note" key={r}>→ {r}</div>)}
          {c.a.status !== 'incompatible' && c.a.options.map(o => (
            <div className="stat" key={o.dtype}><span className="mono">{o.dtype} - download {bytes(o.downloadBytes)} - est. RAM {bytes(o.runtimeMemoryBytes)} ({o.fit})</span>
              <button className="link" disabled={model.status === 'loading'} onClick={() => startLoad(c, o.dtype, o.downloadBytes)}>download &amp; load</button></div>))}
        </div>
      ))}
      {!shown.length && cards.length > 0 && <div className="card empty">All results hidden by filters.</div>}

      <h2>Downloaded models (browser cache)</h2>
      <div className="card">
        {cached.length === 0 && <div className="note">Nothing cached.</div>}
        {cached.map(c => <div className="stat" key={c.id}><span>{c.id} ({bytes(c.bytes)}, {c.files} files)</span><button className="link" onClick={async () => { if (confirm(`Remove cached files for ${c.id}?`)) { await removeCachedModel(c.id); setCached(await listCachedModels()); } }}>remove</button></div>)}
      </div>

      <h2>Device capability (detected, not assumed)</h2>
      {!caps ? <div className="card empty">Probing…</div> : (
        <div className="card">
          {[['WebGPU', caps.webgpuNote], ['WebAssembly', caps.wasm ? 'yes' : 'no'], ['Shared-memory threads', caps.threads ? 'yes' : 'no (WASM runs single-threaded)'], ['Web Workers', caps.worker ? 'yes' : 'no'], ['IndexedDB', caps.idb ? 'yes' : 'no'], ['Service worker (offline)', caps.sw ? 'yes' : 'no'], ['Approx. device memory', caps.deviceMemoryGB ? `${caps.deviceMemoryGB} GB (browser-coarsened)` : 'not exposed'], ['Logical cores', caps.cores ?? 'unknown']].map(([k, v]) => <div className="stat" key={String(k)}><span>{k}</span><span className="mono">{String(v)}</span></div>)}
          {Object.entries(caps.limits).map(([k, v]) => <div className="stat" key={k}><span>{k}</span><span className="mono">{bytes(v)}</span></div>)}
          {caps.err && <div className="note">WebGPU probe error: {caps.err}</div>}
          <div className="note">Browsers do not expose exact free GPU memory; memory figures above are rough estimates. The inference runtime fetches its WebAssembly files from a CDN on first use, so the first load needs internet access.</div>
        </div>
      )}
    </>
  );
}

export function LabScreen() {
  const [tab, setTab] = useState<'models' | 'minds'>('models');
  return (
    <>
      <div className="seg" role="group" aria-label="Laboratory section" style={{ marginBottom: 10 }}>
        <button className={tab === 'models' ? 'on' : ''} onClick={() => setTab('models')}>Models</button>
        <button className={tab === 'minds' ? 'on' : ''} onClick={() => setTab('minds')}>Personalities</button>
      </div>
      {tab === 'models' ? <ModelsPanel /> : <PersonalitiesPanel />}
    </>
  );
}
