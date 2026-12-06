import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PandoraStore, type ExperimentMeta } from '../persist/db';
import { BatchRunner, type RunnerState } from '../worker/runner';
import { ESRunner, ES_IDLE, type ESLive } from '../worker/es-runner';
import type { ESRunRecord } from '../persist/db';
import { InferenceClient } from '../models/client';
import type { Assessment, Dtype, ModelInfo } from '../models/types';
import type { GenOpts } from '../models/engine';
import type { ProfileResult } from '../models/profiler';
import type { ModelConfig } from '../engine/types';

export interface ModelState {
  status: 'none' | 'loading' | 'ready' | 'error'; info?: ModelInfo; assessment?: Assessment; dtype?: Dtype; device?: 'webgpu' | 'wasm';
  progress?: { file: string; pct: number; loadedBytes: number; totalBytes: number }; loadMs?: number; error?: string;
  gen: GenOpts & { contextBudget: number }; profile?: ProfileResult; sizeBytes?: number;
}
export const DEFAULT_GEN = { temperature: 0.3, topP: 0.9, maxNewTokens: 220, contextBudget: 3500 };

interface Ctx {
  store: PandoraStore | null; metas: ExperimentMeta[]; refresh: () => void; runner: BatchRunner | null; run: RunnerState;
  es: ESLive; esRunner: ESRunner | null; esRuns: ESRunRecord[]; refreshES: () => void;
  theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void; error: string | null;
  model: ModelState; client: InferenceClient | null; setGen: (g: ModelState['gen']) => void; setProfile: (p: ProfileResult) => void;
  loadModel: (info: ModelInfo, assessment: Assessment, dtype: Dtype, device: 'webgpu' | 'wasm', sizeBytes: number) => Promise<void>; unloadModel: () => void; modelConfig: () => ModelConfig | null;
}
const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<PandoraStore | null>(null);
  const [metas, setMetas] = useState<ExperimentMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<RunnerState>({ jobs: [], paused: false, log: [], running: false, live: null });
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => (localStorage.getItem('pandora-theme') as 'dark' | 'light') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [es, setEs] = useState<ESLive>(ES_IDLE);
  const [esRuns, setEsRuns] = useState<ESRunRecord[]>([]);
  const storeRef = useRef<PandoraStore | null>(null);
  const clientRef = useRef<InferenceClient | null>(null);
  const [model, setModel] = useState<ModelState>({ status: 'none', gen: DEFAULT_GEN });
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pandora-theme', theme); }, [theme]);
  useEffect(() => {
    PandoraStore.open().then(s => { storeRef.current = s; setStore(s); s.listES().then(setEsRuns).catch(() => undefined); return s.listMeta(); }).then(setMetas)
      .catch(e => setError(`Local storage (IndexedDB) is unavailable: ${(e as Error).message}. Results cannot be saved in this browser mode.`));
    navigator.storage?.persist?.().catch(() => undefined);
  }, []);
  const refresh = useCallback(() => { storeRef.current?.listMeta().then(setMetas); }, []);
  const refreshES = useCallback(() => { storeRef.current?.listES().then(setEsRuns); }, []);
  const esRunner = useMemo(() => new ESRunner(store, setEs, refreshES, () => clientRef.current), [store, refreshES]);
  const runner = useMemo(() => (store ? new BatchRunner(store, setRun, refresh, () => clientRef.current) : null), [store, refresh]);
  const unloadModel = useCallback(() => { clientRef.current?.terminate(); clientRef.current = null; setModel(m => ({ gen: m.gen, status: 'none' })); }, []);
  const loadModel = useCallback(async (info: ModelInfo, assessment: Assessment, dtype: Dtype, device: 'webgpu' | 'wasm', sizeBytes: number) => {
    clientRef.current?.terminate(); const c = new InferenceClient(); clientRef.current = c;
    setModel(m => ({ gen: m.gen, status: 'loading', info, assessment, dtype, device, sizeBytes }));
    try {
      const loadMs = await c.load({ id: info.id, revision: info.revision, dtype, device }, p => setModel(m => m.status === 'loading' ? { ...m, progress: { file: p.file, pct: p.total ? (100 * p.loaded) / p.total : 0, loadedBytes: p.loaded, totalBytes: p.total } } : m));
      if (clientRef.current !== c) return;
      setModel(m => ({ ...m, status: 'ready', loadMs, progress: undefined }));
    } catch (e) { if (clientRef.current === c) { setModel(m => ({ ...m, status: (e as Error).message === 'inference cancelled' ? 'none' : 'error', error: (e as Error).message, progress: undefined })); } }
  }, []);
  const setGen = useCallback((gen: ModelState['gen']) => setModel(m => ({ ...m, gen })), []);
  const setProfile = useCallback((profile: ProfileResult) => setModel(m => ({ ...m, profile })), []);
  const modelConfig = useCallback((): ModelConfig | null => {
    if (model.status !== 'ready' || !model.info || !model.dtype || !model.device) return null;
    return { id: model.info.id, revision: model.info.revision, dtype: model.dtype, device: model.device, runtime: 'transformers.js', temperature: model.gen.temperature, topP: model.gen.topP, maxNewTokens: model.gen.maxNewTokens, contextBudget: model.gen.contextBudget, params: model.info.params, license: model.info.license, sizeBytes: model.sizeBytes ?? 0 };
  }, [model]);
  return <C.Provider value={{ store, metas, refresh, runner, run, es, esRunner, esRuns, refreshES, theme, setTheme: setThemeState, error, model, client: clientRef.current, setGen, setProfile, loadModel, unloadModel, modelConfig }}>{children}</C.Provider>;
}
