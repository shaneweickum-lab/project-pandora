/**
 * Deterministic, keyed random draws.
 *
 * Every draw is a pure function of (seed, stream, key). There is no shared
 * mutable generator, so one AI decision can never shift an unrelated external
 * draw. Streams are namespaces; keys are stable event/entity identifiers.
 */
export type StreamId =
  | 'weather' | 'economy' | 'politics' | 'technology'
  | 'population' | 'business' | 'ceo' | 'ai';

export const STREAMS: StreamId[] = [
  'weather', 'economy', 'politics', 'technology', 'population', 'business', 'ceo', 'ai',
];

function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** Continuous uniform value in [0, 1) for (seed, stream, key). */
export function unit(seed: string, stream: StreamId, key: string): number {
  const [a, b, c, d] = cyrb128(`${seed}|${stream}|${key}`);
  const r = sfc32(a, b, c, d);
  for (let i = 0; i < 12; i++) r();
  const hi = Math.floor(r() * 4294967296) >>> 11; // 21 bits
  const lo = Math.floor(r() * 4294967296);        // 32 bits
  return (hi * 4294967296 + lo) / 9007199254740992; // 2^53, strictly < 1
}

/** Continuous value in [0, 100) - the authoritative "dice". */
export function roll100(seed: string, stream: StreamId, key: string): number {
  const v = unit(seed, stream, key) * 100;
  return v >= 100 ? 99.99999999999999 : v;
}

/** Uniform in [lo, hi) keyed. */
export function range(seed: string, stream: StreamId, key: string, lo: number, hi: number): number {
  return lo + unit(seed, stream, key) * (hi - lo);
}

/** Approximately normal (Box-Muller on two keyed draws). */
export function normal(seed: string, stream: StreamId, key: string, mean = 0, sd = 1): number {
  const u1 = Math.max(1e-12, unit(seed, stream, key + '#a'));
  const u2 = unit(seed, stream, key + '#b');
  return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function int(seed: string, stream: StreamId, key: string, lo: number, hiInclusive: number): number {
  return Math.floor(range(seed, stream, key, lo, hiInclusive + 1));
}

export function pick<T>(seed: string, stream: StreamId, key: string, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(unit(seed, stream, key) * items.length))];
}

/** Stable 53-bit hash for state fingerprints. */
export function hash53(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
