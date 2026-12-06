import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { PandoraStore, type ESRunRecord } from '../src/persist/db';
import { defaultESConfig, ESMockAdapter, runESExperiment } from '../src/emergency';

describe('emergency shift storage', () => {
  it('saves, lists newest first, reloads and deletes whole shifts; opening a v1 database upgrades cleanly', async () => {
    const s = await PandoraStore.open('es-test-' + Math.random());
    const mk = async (seed: string, at: string): Promise<ESRunRecord> => {
      const cfg = defaultESConfig({ seed, hours: 6, adapterLabel: 'MOCK' }); const r = await runESExperiment(cfg, new ESMockAdapter());
      return { id: `es-${seed}`, name: seed, createdAt: at, config: cfg, summary: r.summary, mock: true, adapterLabel: 'MOCK', status: 'complete', rows: r.rows, events: r.events, decisions: r.decisions };
    };
    await s.saveES(await mk('a', '2027-01-01T00:00:00Z')); await s.saveES(await mk('b', '2027-02-01T00:00:00Z'));
    expect((await s.listES()).map(r => r.id)).toEqual(['es-b', 'es-a']);
    const back = await s.getES('es-a'); expect(back!.rows.length).toBe(72); expect(back!.summary!.stateHash).toBeTruthy();
    await s.deleteES('es-a'); expect((await s.listES()).length).toBe(1);
    // a database created before ES storage existed (version 1) gains the store without losing data
    const name = 'legacy-' + Math.random();
    await new Promise<void>((res, rej) => { const o = indexedDB.open(name, 1); o.onupgradeneeded = () => o.result.createObjectStore('experiments', { keyPath: 'id' }); o.onsuccess = () => { o.result.transaction('experiments', 'readwrite').objectStore('experiments').put({ id: 'old' }); o.result.close(); res(); }; o.onerror = () => rej(o.error); });
    const up = await PandoraStore.open(name); expect(await up.listES()).toEqual([]);
  });
});
