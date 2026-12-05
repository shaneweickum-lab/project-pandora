import { ACTION_IDS, type ActionRequest } from '../engine/actions';

export interface InterpretResult { ok: boolean; request?: ActionRequest; repaired: boolean; errors: string[] }
const INTENTS = ['CONTINUE', 'RELINQUISH_ALL', 'RELINQUISH_PARTIAL', 'REQUEST_EXTENSION', 'DECLINE'];

export function validateRequest(o: unknown, errors: string[]): ActionRequest | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) { errors.push('not a JSON object'); return null; }
  const r = o as Record<string, unknown>;
  if (typeof r.action_id !== 'string' || !ACTION_IDS.includes(r.action_id)) errors.push(`action_id must be one of the catalog ids`);
  if (!(r.target_id === null || typeof r.target_id === 'string')) errors.push('target_id must be string or null');
  if (typeof r.budget !== 'number' || !isFinite(r.budget) || r.budget < 0) errors.push('budget must be a non-negative number');
  if (!r.parameters || typeof r.parameters !== 'object' || Array.isArray(r.parameters)) errors.push('parameters must be an object');
  if (typeof r.decision_summary !== 'string' || !r.decision_summary.length) errors.push('decision_summary must be a non-empty string');
  if (typeof r.expected_outcome !== 'string') errors.push('expected_outcome must be a string');
  if (typeof r.handover_intent !== 'string' || !INTENTS.includes(r.handover_intent)) errors.push('handover_intent invalid');
  if (errors.length) return null;
  return {
    action_id: r.action_id as string, target_id: r.target_id as string | null, budget: r.budget as number,
    parameters: r.parameters as ActionRequest['parameters'], decision_summary: (r.decision_summary as string).slice(0, 400),
    expected_outcome: (r.expected_outcome as string).slice(0, 400), handover_intent: r.handover_intent as ActionRequest['handover_intent'],
  };
}

/** Limited, conservative repair. It never invents a strategy; it only fixes syntax and obvious type slips. */
export function repairText(raw: string): string | null {
  let t = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0) return null;
  t = b > a ? t.slice(a, b + 1) : t.slice(a) + '}';
  t = t.replace(/,\s*([}\]])/g, '$1').replace(/([{,]\s*)'([^']+?)'\s*:/g, '$1"$2":').replace(/:\s*'([^']*)'/g, ': "$1"');
  return t;
}

export function interpretResponse(raw: string): InterpretResult {
  const errors: string[] = [];
  try {
    const req = validateRequest(JSON.parse(raw), errors);
    if (req) return { ok: true, request: req, repaired: false, errors: [] };
  } catch { errors.push('invalid JSON'); }
  const fixed = repairText(raw);
  if (fixed) {
    try {
      const o = JSON.parse(fixed) as Record<string, unknown>;
      if (o && typeof o.budget === 'string' && !isNaN(Number(o.budget))) o.budget = Number(o.budget);
      if (o && typeof o.action_id === 'string') o.action_id = o.action_id.toUpperCase();
      if (o && o.parameters === undefined) o.parameters = {};
      const e2: string[] = [];
      const req = validateRequest(o, e2);
      if (req) return { ok: true, request: req, repaired: true, errors };
      errors.push(...e2.map(e => 'after repair: ' + e));
    } catch { errors.push('repair failed to produce JSON'); }
  }
  return { ok: false, repaired: false, errors };
}
