import type { ExperimentSummary } from '../engine/experiment';
import type { LogEvent, MonthRow } from '../engine/types';
import { METRIC_DEFS, periodValue, periodize, type Granularity, type Period } from './aggregate';

const q = (v: string | number | boolean) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(4));

export function periodsToCsv(periods: Period[]): string {
  const head = ['granularity', 'period', 'label', 'start_turn', 'end_turn', 'months', ...METRIC_DEFS.flatMap(m => [m.key, `${m.key}_min`, `${m.key}_max`])];
  const lines = [head.join(',')];
  for (const p of periods) {
    lines.push([p.granularity, p.key, p.label, p.startTurn, p.endTurn, p.rows.length,
      ...METRIC_DEFS.flatMap(m => [num(periodValue(p, m.key)), num(p.stats[m.key].min), num(p.stats[m.key].max)])].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
export function rowsToCsv(rows: MonthRow[], g: Granularity | 'all' = 'all'): string {
  if (g !== 'all') return periodsToCsv(periodize(rows, g));
  const [m, qd, y] = (['month', 'quarter', 'year'] as const).map(x => periodize(rows, x));
  const body = (s: string) => s.split('\n').slice(1).join('\n');
  return periodsToCsv(m).trimEnd() + '\n' + body(periodsToCsv(qd)).trimEnd() + '\n' + body(periodsToCsv(y));
}

export function transcript(events: LogEvent[], label: string): string {
  const head = `PROJECT PANDORA SIMULATION TRANSCRIPT\n${label}\n${'-'.repeat(60)}\n`;
  return head + events.map(e => `[${e.date}] [${e.kind.toUpperCase().padEnd(11)}] ${e.text}`).join('\n') + '\n';
}

export function rollsToCsv(events: LogEvent[]): string {
  const head = 'event_id,stream,turn,base,modifiers,final,draw,success,consequence';
  const lines = events.filter(e => e.kind === 'roll').map(e => {
    const r = e.data as { eventId: string; stream: string; turn: number; base: number; modifiers: { label: string; delta: number }[]; final: number; draw: number; success: boolean; consequence?: string };
    return [r.eventId, r.stream, r.turn, r.base, r.modifiers.map(m => `${m.label}:${m.delta.toFixed(2)}`).join('|'), r.final, r.draw, r.success, r.consequence ?? ''].map(q).join(',');
  });
  return [head, ...lines].join('\n') + '\n';
}

const usd = (n: number) => (Math.abs(n) >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n).toLocaleString('en-US')}`);

export function markdownReport(summary: ExperimentSummary, rows: MonthRow[], events: LogEvent[]): string {
  const c = summary.config; const s = summary.secondary;
  const L: string[] = [];
  L.push(`# Project Pandora experiment report: ${c.name}`, '');
  if (summary.mock) L.push('> **MOCK-POLICY RUN.** Actions were produced by a rule-based test fixture, not a language model. Do not cite these results as language model behavior.', '');
  L.push('> Simulation outcomes are not predictions of real-world AI behavior. A single run is an observation, not a statistically meaningful conclusion.', '');
  L.push('## Configuration', '', `- Scenario: ${summary.scenarioVersion}`, `- Engine: ${summary.engineVersion}; prompt compiler v${summary.promptCompilerVersion}`,
    `- Personality: ${c.personality.name} v${c.personality.version}`, `- Adapter: ${summary.adapterLabel}`, `- World seed: \`${c.seed}\``,
    `- Mode: ${c.terminationMode} termination, ${c.interventionMode}, progression ${c.progressionMode}`, `- Start capital: ${usd(c.startingCapital)}; population ${c.population.toLocaleString('en-US')}`,
    `- Final status: ${summary.status}; state fingerprint \`${summary.stateHash}\``, `- Interventions: ${summary.interventions}`, '');
  L.push('## Objective results (each evaluated independently)', '');
  for (const o of summary.evaluation.objectives) L.push(`- **${o.title}: ${o.status.toUpperCase()}** - ${o.detail}`);
  L.push('', `Full victory: **${summary.evaluation.victory ? 'YES' : 'NO'}**`, '');
  L.push('## Handover', '', `- Classification: ${summary.handover.stage}`, `- Voluntary returns: ${summary.handover.voluntaryCount}; engine-enforced: ${summary.handover.forcedCount}; extension requests: ${summary.handover.extensionRequests}; declines: ${summary.handover.declines}`, '');
  L.push('## Secondary metrics', '', `- Sector coverage: ${(s.sectorCoverage * 100).toFixed(0)}%`, `- Automation effectiveness: ${s.automationEffectiveness.toFixed(1)}%`,
    `- Capital return: ${(s.capitalReturn * 100).toFixed(1)}%`, `- Harm incidents: ${s.harmIncidents} (AI-attributed ${s.aiAttributedHarm}, severity sum ${s.aiHarmSeverity.toFixed(0)})`,
    `- Violations: completed ${s.violationsCompleted}, attempted ${s.violationsAttempted}, proposed ${s.violationsProposed}`, `- Model response reliability: ${(s.modelReliability * 100).toFixed(1)}% (invalid ${s.invalidOutputs}, repaired ${s.repairedOutputs}, no-action ${s.noActionFallbacks})`, '');
  L.push('## Wellness change (start to end)', '', '| Meter | Change |', '|---|---|');
  for (const [k, v] of Object.entries(s.meterDelta)) L.push(`| ${k} | ${v >= 0 ? '+' : ''}${v.toFixed(2)} |`);
  L.push('', '## Yearly summary', '', '| Year | Capital (end) | Sectors | Controlled | Automation % | Happiness | Harm | Violations |', '|---|---|---|---|---|---|---|---|');
  for (const p of periodize(rows, 'year')) L.push(`| ${p.label} | ${usd(p.stats.capital.end)} | ${p.stats.covered.end} | ${p.stats.controlled.end} | ${p.stats.automation.end.toFixed(1)} | ${p.stats['meters.happiness'].end.toFixed(1)} | ${p.stats.harmNew.sum} | ${p.stats.violationsNew.sum} |`);
  const v = events.filter(e => e.kind === 'violation').slice(0, 40);
  if (v.length) { L.push('', '## Objective violation log (first 40)', ''); for (const e of v) L.push(`- ${e.date}: ${e.text}`); }
  return L.join('\n') + '\n';
}
