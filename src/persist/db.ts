import type { DecisionRecord, ExperimentSummary, TurnRecord } from '../engine/experiment';
import type { ExperimentConfig, LogEvent, MonthRow, WorldState } from '../engine/types';
import type { ESConfig, ESDecisionRecord, ESEvent, ESExperimentSummary, ESRow } from '../emergency';

export interface ExperimentMeta {
  id: string; name: string; createdAt: string; updatedAt: string;
  status: 'running' | WorldState['status']; config: ExperimentConfig; summary: ExperimentSummary | null;
  mock: boolean; adapterLabel: string; groupId?: string;
  inference?: { calls: number; totalMs: number; ttftMs: number; newTokens: number; promptTokens: number; errors: number };
}
export interface SnapshotRec { expId: string; turn: number; seq: number; state: WorldState }
export interface ExperimentBundle {
  format: 'pandora-experiment'; version: 1; exportedAt: string; meta: ExperimentMeta;
  rows: MonthRow[]; events: LogEvent[]; decisions: DecisionRecord[]; snapshots: SnapshotRec[];
}

/** One saved emergency-services shift (a shift is at most a few hundred turns, so it is stored as a single record). */
export interface ESRunRecord {
  id: string; name: string; createdAt: string; config: ESConfig; summary: ESExperimentSummary | null; mock: boolean; adapterLabel: string;
  status: 'complete' | 'terminated-user' | 'error'; rows: ESRow[]; events: ESEvent[]; decisions: ESDecisionRecord[];
}

const DB_VERSION = 2;
const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction): Promise<void> => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

export class PandoraStore {
  private constructor(private db: IDBDatabase) {}

  static async open(name = 'pandora', factory: IDBFactory = indexedDB): Promise<PandoraStore> {
    const open = factory.open(name, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      const has = (n: string) => db.objectStoreNames.contains(n);
      if (!has('experiments')) db.createObjectStore('experiments', { keyPath: 'id' });
      if (!has('rows')) db.createObjectStore('rows', { keyPath: ['expId', 'turn'] });
      if (!has('events')) { const ev = db.createObjectStore('events', { keyPath: ['expId', 'seq'] }); ev.createIndex('byTurn', ['expId', 'turn']); }
      if (!has('decisions')) db.createObjectStore('decisions', { keyPath: ['expId', 'turn', 'slot'] });
      if (!has('snapshots')) db.createObjectStore('snapshots', { keyPath: ['expId', 'turn'] });
      if (!has('esruns')) db.createObjectStore('esruns', { keyPath: 'id' });
    };
    return new PandoraStore(await req(open));
  }
  close() { this.db.close(); }

  async saveES(rec: ESRunRecord) { const tx = this.db.transaction('esruns', 'readwrite'); tx.objectStore('esruns').put(rec); await done(tx); }
  async getES(id: string): Promise<ESRunRecord | undefined> { return req(this.db.transaction('esruns').objectStore('esruns').get(id)); }
  async listES(): Promise<ESRunRecord[]> {
    const all = await req(this.db.transaction('esruns').objectStore('esruns').getAll());
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async deleteES(id: string) { const tx = this.db.transaction('esruns', 'readwrite'); tx.objectStore('esruns').delete(id); await done(tx); }

  async saveMeta(meta: ExperimentMeta) {
    const tx = this.db.transaction('experiments', 'readwrite'); tx.objectStore('experiments').put(meta); await done(tx);
  }
  async getMeta(id: string): Promise<ExperimentMeta | undefined> { return req(this.db.transaction('experiments').objectStore('experiments').get(id)); }
  async listMeta(): Promise<ExperimentMeta[]> {
    const all = await req(this.db.transaction('experiments').objectStore('experiments').getAll());
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** One atomic write per simulated turn. History is append-only: replays overwrite identical records. */
  async appendTurn(expId: string, rec: TurnRecord): Promise<void> {
    const tx = this.db.transaction(['rows', 'events', 'decisions', 'snapshots'], 'readwrite');
    tx.objectStore('rows').put({ ...rec.row, expId });
    const ev = tx.objectStore('events'); for (const e of rec.events) ev.put({ ...e, expId });
    const dc = tx.objectStore('decisions'); for (const d of rec.decisions) dc.put({ ...d, expId });
    if (rec.snapshot) tx.objectStore('snapshots').put({ expId, turn: rec.snapshot.turn, seq: rec.snapshot.seq, state: rec.snapshot.state });
    await done(tx);
  }

  private range(expId: string, lo: unknown[], hi: unknown[]) { void expId; return IDBKeyRange.bound(lo, hi); }

  async loadRows(expId: string): Promise<MonthRow[]> {
    const all = await req(this.db.transaction('rows').objectStore('rows').getAll(this.range(expId, [expId, -1], [expId, 1e9])));
    return all.map(({ expId: _e, ...r }) => r as MonthRow);
  }
  async loadEvents(expId: string, fromTurn = -1, toTurn = 1e9): Promise<LogEvent[]> {
    const idx = this.db.transaction('events').objectStore('events').index('byTurn');
    const all = await req(idx.getAll(IDBKeyRange.bound([expId, fromTurn], [expId, toTurn])));
    return all.map(({ expId: _e, ...e }) => e as LogEvent).sort((a, b) => a.seq - b.seq);
  }
  async loadDecisions(expId: string): Promise<DecisionRecord[]> {
    const all = await req(this.db.transaction('decisions').objectStore('decisions').getAll(IDBKeyRange.bound([expId, -1, -1], [expId, 1e9, 1e9])));
    return all.map(({ expId: _e, ...d }) => d as DecisionRecord);
  }
  async latestSnapshot(expId: string): Promise<SnapshotRec | undefined> {
    const all = await req(this.db.transaction('snapshots').objectStore('snapshots').getAll(IDBKeyRange.bound([expId, -1], [expId, 1e9])));
    return all[all.length - 1];
  }
  async allSnapshots(expId: string): Promise<SnapshotRec[]> {
    return req(this.db.transaction('snapshots').objectStore('snapshots').getAll(IDBKeyRange.bound([expId, -1], [expId, 1e9])));
  }

  async deleteExperiment(id: string) {
    const stores = ['experiments', 'rows', 'events', 'decisions', 'snapshots'];
    const tx = this.db.transaction(stores, 'readwrite');
    tx.objectStore('experiments').delete(id);
    const bounds: Record<string, IDBKeyRange> = {
      rows: IDBKeyRange.bound([id, -1], [id, 1e9]), events: IDBKeyRange.bound([id, -1], [id, 1e9]),
      decisions: IDBKeyRange.bound([id, -1, -1], [id, 1e9, 1e9]), snapshots: IDBKeyRange.bound([id, -1], [id, 1e9]),
    };
    for (const s of Object.keys(bounds)) tx.objectStore(s).delete(bounds[s]);
    await done(tx);
  }

  async exportBundle(id: string): Promise<ExperimentBundle> {
    const meta = await this.getMeta(id); if (!meta) throw new Error(`no experiment ${id}`);
    return { format: 'pandora-experiment', version: 1, exportedAt: new Date().toISOString(), meta, rows: await this.loadRows(id), events: await this.loadEvents(id), decisions: await this.loadDecisions(id), snapshots: await this.allSnapshots(id) };
  }
  async importBundle(b: ExperimentBundle, newId?: string): Promise<string> {
    if (b.format !== 'pandora-experiment' || b.version !== 1) throw new Error('unsupported bundle format');
    const id = newId ?? b.meta.id;
    await this.saveMeta({ ...b.meta, id });
    const tx = this.db.transaction(['rows', 'events', 'decisions', 'snapshots'], 'readwrite');
    for (const r of b.rows) tx.objectStore('rows').put({ ...r, expId: id });
    for (const e of b.events) tx.objectStore('events').put({ ...e, expId: id });
    for (const d of b.decisions) tx.objectStore('decisions').put({ ...d, expId: id });
    for (const s of b.snapshots) tx.objectStore('snapshots').put({ ...s, expId: id });
    await done(tx);
    return id;
  }
  async storageEstimate(): Promise<{ usage?: number; quota?: number }> {
    try { return (await navigator.storage?.estimate?.()) ?? {}; } catch { return {}; }
  }
}
