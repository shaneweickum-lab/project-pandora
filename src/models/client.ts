import type { GenOpts, GenResult, LoadOpts } from './engine';

type Progress = { file: string; loaded: number; total: number; status: string };

/** Main-thread handle to the inference worker. terminate() cancels a download and frees memory. */
export class InferenceClient {
  private w: Worker; private pending = new Map<number, { res: (r: GenResult) => void; rej: (e: Error) => void }>(); private nid = 1;
  private loadWaiter: { res: (ms: number) => void; rej: (e: Error) => void } | null = null; private onProgress?: (p: Progress) => void;
  constructor() {
    this.w = new Worker(new URL('../worker/infer.worker.ts', import.meta.url), { type: 'module' });
    this.w.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === 'progress') this.onProgress?.(m.p);
      else if (m.type === 'loaded') { this.loadWaiter?.res(m.loadMs); this.loadWaiter = null; }
      else if (m.type === 'result') { this.pending.get(m.id)?.res(m.r); this.pending.delete(m.id); }
      else if (m.type === 'error') {
        const err = new Error(m.message);
        if (m.id !== undefined && this.pending.has(m.id)) { this.pending.get(m.id)!.rej(err); this.pending.delete(m.id); } else { this.loadWaiter?.rej(err); this.loadWaiter = null; }
      }
    };
    this.w.onerror = ev => { const err = new Error(ev.message || 'inference worker crashed'); this.loadWaiter?.rej(err); for (const p of this.pending.values()) p.rej(err); this.pending.clear(); };
  }
  load(opts: Omit<LoadOpts, 'onProgress'>, onProgress: (p: Progress) => void): Promise<number> {
    this.onProgress = onProgress;
    return new Promise((res, rej) => { this.loadWaiter = { res, rej }; this.w.postMessage({ type: 'load', opts }); });
  }
  generate = (prompt: string, g: GenOpts): Promise<GenResult> => new Promise((res, rej) => { const id = this.nid++; this.pending.set(id, { res, rej }); this.w.postMessage({ type: 'generate', id, prompt, g }); });
  terminate() { this.w.terminate(); const err = new Error('inference cancelled'); this.loadWaiter?.rej(err); for (const p of this.pending.values()) p.rej(err); this.pending.clear(); }
}

const CACHE = 'transformers-cache';
export interface CachedModel { id: string; bytes: number; files: number }
export async function listCachedModels(): Promise<CachedModel[]> {
  if (!('caches' in self)) return [];
  const c = await caches.open(CACHE); const out = new Map<string, CachedModel>();
  for (const req of await c.keys()) {
    const m = new URL(req.url).pathname.match(/^\/([^/]+\/[^/]+)\/resolve\//); if (!m) continue;
    const r = await c.match(req); let len = Number(r?.headers.get('content-length') ?? 0);
    if (!len && r?.body) { const rd = r.clone().body!.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; len += value.byteLength; } } // streamed responses carry no length header
    const e = out.get(m[1]) ?? { id: m[1], bytes: 0, files: 0 }; e.bytes += len; e.files++; out.set(m[1], e);
  }
  return [...out.values()];
}
export async function removeCachedModel(id: string): Promise<number> {
  const c = await caches.open(CACHE); let n = 0;
  for (const req of await c.keys()) if (new URL(req.url).pathname.startsWith(`/${id}/`)) { await c.delete(req); n++; }
  return n;
}
