import { useEffect, useState } from 'react';
import { bytes } from '../format';

interface Caps { webgpu: string; limits: Record<string, number>; wasm: boolean; threads: boolean; mem?: number; cores?: number; worker: boolean; idb: boolean; sw: boolean; err?: string }

export function LabScreen() {
  const [c, setC] = useState<Caps | null>(null);
  useEffect(() => {
    (async () => {
      const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ limits: Record<string, number>; info?: { vendor?: string; architecture?: string } } | null> }; deviceMemory?: number };
      let webgpu = 'not supported', limits: Record<string, number> = {}, err: string | undefined;
      try {
        if (nav.gpu) { const a = await nav.gpu.requestAdapter(); if (a) { webgpu = `adapter available${a.info?.vendor ? ` (${a.info.vendor})` : ''}`; for (const k of ['maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeWorkgroupStorageSize', 'maxTextureDimension2D']) limits[k] = (a.limits as unknown as Record<string, number>)[k]; } else webgpu = 'API present, no adapter'; }
      } catch (e) { err = (e as Error).message; }
      setC({ webgpu, limits, wasm: typeof WebAssembly === 'object', threads: typeof SharedArrayBuffer !== 'undefined', mem: nav.deviceMemory, cores: navigator.hardwareConcurrency, worker: typeof Worker !== 'undefined', idb: 'indexedDB' in window, sw: 'serviceWorker' in navigator, err });
    })();
  }, []);
  return (
    <>
      <div className="banner"><b>Model Laboratory: Phase 3, not built yet.</b> This tab currently reports what your device can do. Hugging Face discovery, model downloads, WebGPU/WASM inference adapters and the benchmark profiler are not implemented, and no model compatibility is claimed. Experiments use the labeled mock adapter.</div>
      <h2>Device capability (detected, not assumed)</h2>
      {!c ? <div className="card empty">Probing…</div> : (
        <div className="card">
          {[['WebGPU', c.webgpu], ['WebAssembly', c.wasm ? 'yes' : 'no'], ['Shared memory threads (cross-origin isolated)', c.threads ? 'yes' : 'no'], ['Web Workers', c.worker ? 'yes' : 'no'], ['IndexedDB', c.idb ? 'yes' : 'no'], ['Service worker (offline)', c.sw ? 'yes' : 'no'], ['Approx. device memory', c.mem ? `${c.mem} GB (browser-coarsened)` : 'not exposed'], ['Logical cores', c.cores ?? 'unknown']].map(([k, v]) => <div className="stat" key={String(k)}><span>{k}</span><span className="mono">{String(v)}</span></div>)}
          {Object.entries(c.limits).map(([k, v]) => <div className="stat" key={k}><span>{k}</span><span className="mono">{k.includes('Size') ? bytes(v) : v}</span></div>)}
          {c.err && <div className="note">WebGPU probe error: {c.err}</div>}
          <div className="note">Browsers do not expose exact free GPU memory; adapter limits are only a rough guide to what a model could fit.</div>
        </div>
      )}
    </>
  );
}
