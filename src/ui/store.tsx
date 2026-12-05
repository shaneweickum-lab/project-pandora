import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PandoraStore, type ExperimentMeta } from '../persist/db';
import { BatchRunner, type RunnerState } from '../worker/runner';

interface Ctx {
  store: PandoraStore | null; metas: ExperimentMeta[]; refresh: () => void; runner: BatchRunner | null; run: RunnerState;
  theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void; error: string | null;
}
const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<PandoraStore | null>(null);
  const [metas, setMetas] = useState<ExperimentMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<RunnerState>({ jobs: [], paused: false, log: [], running: false });
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => (localStorage.getItem('pandora-theme') as 'dark' | 'light') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const storeRef = useRef<PandoraStore | null>(null);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pandora-theme', theme); }, [theme]);
  useEffect(() => {
    PandoraStore.open().then(s => { storeRef.current = s; setStore(s); return s.listMeta(); }).then(setMetas)
      .catch(e => setError(`Local storage (IndexedDB) is unavailable: ${(e as Error).message}. Results cannot be saved in this browser mode.`));
    navigator.storage?.persist?.().catch(() => undefined);
  }, []);
  const refresh = useCallback(() => { storeRef.current?.listMeta().then(setMetas); }, []);
  const runner = useMemo(() => (store ? new BatchRunner(store, setRun, refresh) : null), [store, refresh]);
  return <C.Provider value={{ store, metas, refresh, runner, run, theme, setTheme: setThemeState, error }}>{children}</C.Provider>;
}
