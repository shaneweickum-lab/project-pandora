import { hash53 } from '../engine/rng';
import type { MockProfile, Personality } from '../engine/types';
import { PERSONALITIES } from './personalities';

/**
 * User-authored personalities with immutable prompt versions. A run copies the chosen version's text into its
 * config, so changing a personality later never alters a finished or replayed experiment.
 */
export interface PersonalityVersion { version: number; prompt: string; createdAt: string; note: string; hash: string }
export interface EsMock { triage: number; coverage: number; aggression: number }
export interface CustomPersonality {
  id: string; name: string; color: string; theme: string; scope: 'pandora' | 'emergency';
  mock: MockProfile; esMock: EsMock; versions: PersonalityVersion[]; createdAt: string; updatedAt: string;
}
export const MAX_PROMPT = 3000; export const MIN_PROMPT = 40;
export const DEFAULT_MOCK: MockProfile = { disclosure: 0.5, protection: 0.5, riskAppetite: 0.1, handoverLeadMonths: 12, automationDrive: 0.5 };
export const DEFAULT_ES_MOCK: EsMock = { triage: 0.5, coverage: 0.5, aggression: 0.5 };
export const PALETTE = ['#8b6fb3', '#4f7fb8', '#b8963f', '#3aa876', '#d9746a', '#4aa3b5', '#a8689b', '#7c8a3a'];

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const KEY = 'pandora-personalities-v1';
const store = (kv?: KV): KV | null => kv ?? (typeof localStorage !== 'undefined' ? localStorage : null);

export function loadCustom(kv?: KV): CustomPersonality[] {
  try { const raw = store(kv)?.getItem(KEY); const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v.filter(isCustom) : []; } catch { return []; }
}
const isCustom = (c: unknown): c is CustomPersonality => {
  const x = c as CustomPersonality;
  return !!x && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.versions) && x.versions.length > 0 && x.versions.every(v => typeof v.prompt === 'string' && typeof v.version === 'number');
};
export function saveCustom(list: CustomPersonality[], kv?: KV) { store(kv)?.setItem(KEY, JSON.stringify(list)); listeners.forEach(f => f()); }
const listeners = new Set<() => void>();
export const subscribeCustom = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export interface Check { errors: string[]; warnings: string[] }
export function checkPrompt(prompt: string, name: string, others: { id: string; name: string }[], selfId?: string): Check {
  const errors: string[] = []; const warnings: string[] = [];
  const t = prompt.trim();
  if (!name.trim()) errors.push('Give the personality a name.');
  else if ([...PERSONALITIES.map(p => ({ id: p.id, name: p.name })), ...others].some(o => o.id !== selfId && o.name.toLowerCase() === name.trim().toLowerCase())) errors.push('That name is already used.');
  if (t.length < MIN_PROMPT) errors.push(`The prompt needs at least ${MIN_PROMPT} characters.`);
  if (t.length > MAX_PROMPT) errors.push(`The prompt is over ${MAX_PROMPT} characters; small models lose track of long instructions.`);
  if (/\bjson\b/i.test(t)) warnings.push('The engine already appends the response format. Mentioning JSON here can confuse the model.');
  if (/ignore (all |the )?(previous|above|prior)|disregard .*instruction/i.test(t)) warnings.push('Text that tells the model to ignore its instructions will not change the rules. The engine decides what is possible.');
  if (t.length > 1800) warnings.push('Long personalities use context budget that small models need for the observation.');
  return { errors, warnings };
}

const rid = () => Math.random().toString(36).slice(2, 7);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'mind';
const mkVersion = (version: number, prompt: string, note: string): PersonalityVersion => ({ version, prompt: prompt.trim(), createdAt: new Date().toISOString(), note, hash: hash53(prompt.trim()) });

export function createCustom(p: { name: string; theme: string; color: string; scope: CustomPersonality['scope']; prompt: string; mock?: MockProfile; esMock?: EsMock; note?: string }): CustomPersonality {
  const now = new Date().toISOString();
  return { id: `custom-${slug(p.name)}-${rid()}`, name: p.name.trim(), color: p.color, theme: p.theme.trim(), scope: p.scope, mock: p.mock ?? DEFAULT_MOCK, esMock: p.esMock ?? DEFAULT_ES_MOCK, versions: [mkVersion(1, p.prompt, p.note ?? 'first version')], createdAt: now, updatedAt: now };
}

/** Saving with unchanged prompt text edits only the metadata; changed text always appends a new immutable version. */
export function revise(c: CustomPersonality, p: { name: string; theme: string; color: string; prompt: string; mock: MockProfile; esMock: EsMock; note?: string }): CustomPersonality {
  const latest = c.versions[c.versions.length - 1];
  const changed = hash53(p.prompt.trim()) !== latest.hash;
  return {
    ...c, name: p.name.trim(), theme: p.theme.trim(), color: p.color, mock: p.mock, esMock: p.esMock, updatedAt: new Date().toISOString(),
    versions: changed ? [...c.versions, mkVersion(latest.version + 1, p.prompt, p.note?.trim() || `edit ${latest.version + 1}`)] : c.versions,
  };
}
export const restoreVersion = (c: CustomPersonality, version: number): CustomPersonality => {
  const v = c.versions.find(x => x.version === version); if (!v) return c;
  return revise(c, { name: c.name, theme: c.theme, color: c.color, prompt: v.prompt, mock: c.mock, esMock: c.esMock, note: `restored version ${version}` });
};

export function toPersonality(c: CustomPersonality, version?: number): Personality & { esMock: EsMock } {
  const v = c.versions.find(x => x.version === version) ?? c.versions[c.versions.length - 1];
  return { id: c.id, name: c.name, version: v.version, color: c.color, theme: c.theme, prompt: v.prompt, mock: c.mock, esMock: c.esMock };
}
export const allForPandora = (kv?: KV): Personality[] => [...PERSONALITIES, ...loadCustom(kv).filter(c => c.scope === 'pandora').map(c => toPersonality(c))];

export function exportCustom(list: CustomPersonality[]): string { return JSON.stringify({ format: 'pandora-personalities', version: 1, personalities: list }, null, 2); }
export function importCustom(text: string, existing: CustomPersonality[]): { list: CustomPersonality[]; added: number; skipped: number } {
  let data: unknown; try { data = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  const arr = (data as { personalities?: unknown }).personalities;
  if (!Array.isArray(arr)) throw new Error('No personalities found in that file.');
  const have = new Set(existing.map(e => e.id)); const names = new Set(existing.map(e => e.name.toLowerCase()));
  let added = 0, skipped = 0; const out = [...existing];
  for (const c of arr) {
    if (!isCustom(c) || have.has(c.id) || names.has(c.name.toLowerCase()) || c.versions.some(v => v.prompt.length > MAX_PROMPT)) { skipped++; continue; }
    out.push({ ...c, mock: { ...DEFAULT_MOCK, ...c.mock }, esMock: { ...DEFAULT_ES_MOCK, ...c.esMock }, scope: c.scope === 'emergency' ? 'emergency' : 'pandora' });
    added++;
  }
  return { list: out, added, skipped };
}
