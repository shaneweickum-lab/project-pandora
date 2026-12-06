import { useState } from 'react';
import { AppProvider, useApp } from './ui/store';
import { RunScreen } from './ui/screens/RunScreen';
import { ResultsScreen } from './ui/screens/ResultsScreen';
import { CompareScreen } from './ui/screens/CompareScreen';
import { DataScreen } from './ui/screens/DataScreen';
import { LabScreen } from './ui/screens/LabScreen';
import { WatchScreen } from './ui/screens/WatchScreen';
import { EmergencyScreen } from './ui/screens/EmergencyScreen';

type Screen = 'run' | 'watch' | 'dispatch' | 'results' | 'compare' | 'data' | 'lab';
const NAV: [Screen, string][] = [['run', 'Run'], ['watch', 'Watch'], ['dispatch', 'Dispatch'], ['results', 'Results'], ['compare', 'Compare'], ['data', 'Data'], ['lab', 'Lab']];

function Shell() {
  const { theme, setTheme, error, run } = useApp();
  const [screen, setScreen] = useState<Screen>('run');
  const [expId, setExpId] = useState<string | null>(null);
  const open = (id: string) => { setExpId(id); setScreen('results'); };
  return (
    <div className="app">
      <header className="top">
        <h1>Project Pandora<small>Intelligence. Decisions. Consequences.</small></h1>
        {run.running && <span className="badge incomplete">running</span>}
        <button aria-label="Toggle light or dark mode" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light' : 'Dark'}</button>
      </header>
      {error && <div className="banner err" role="alert">{error}</div>}
      {screen === 'run' && <RunScreen goResults={open} goWatch={() => setScreen('watch')} />}
      {screen === 'watch' && <WatchScreen goResults={open} goRun={() => setScreen('run')} />}
      {screen === 'dispatch' && <EmergencyScreen />}
      {screen === 'results' && <ResultsScreen expId={expId} setExpId={setExpId} />}
      {screen === 'compare' && <CompareScreen openResults={open} />}
      {screen === 'data' && <DataScreen />}
      {screen === 'lab' && <LabScreen />}
      <nav className="bottom" aria-label="Primary">{NAV.map(([k, l]) => <button key={k} className={screen === k ? 'on' : ''} aria-current={screen === k ? 'page' : undefined} onClick={() => setScreen(k)}>{l}</button>)}</nav>
    </div>
  );
}
export default function App() { return <AppProvider><Shell /></AppProvider>; }
