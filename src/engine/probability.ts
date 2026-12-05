import { roll100, type StreamId } from './rng';

export interface Modifier { label: string; delta: number }

/** Complete, replayable record of one uncertain event. */
export interface RollRecord {
  eventId: string;
  seed: string;
  stream: StreamId;
  turn: number;
  base: number;
  modifiers: Modifier[];
  final: number;
  draw: number;
  success: boolean;
  consequence?: string;
}

export function clampProb(p: number): number {
  return Math.max(0, Math.min(100, p));
}

/**
 * Success iff the UNROUNDED draw is strictly below the calculated probability.
 * Probability 0 can never succeed; probability 100 always succeeds (draw < 100).
 */
export function resolveRoll(
  seed: string, turn: number,
  spec: { eventId: string; stream: StreamId; base: number; modifiers?: Modifier[] },
): RollRecord {
  const modifiers = spec.modifiers ?? [];
  const final = clampProb(spec.base + modifiers.reduce((s, m) => s + m.delta, 0));
  const draw = roll100(seed, spec.stream, spec.eventId);
  return {
    eventId: spec.eventId, seed, stream: spec.stream, turn,
    base: spec.base, modifiers, final, draw, success: draw < final,
  };
}

export const r1 = (x: number) => Math.round(x * 10) / 10;
export const r2 = (x: number) => Math.round(x * 100) / 100;

export function describeRoll(r: RollRecord): string {
  const mods = r.modifiers.length
    ? ' [' + r.modifiers.map(m => `${m.label} ${m.delta >= 0 ? '+' : ''}${r2(m.delta)}`).join(', ') + ']'
    : '';
  return `${r.eventId}: base ${r2(r.base)}%${mods} => ${r2(r.final)}% | draw ${r2(r.draw)} => ${r.success ? 'SUCCESS' : 'no'}`;
}
