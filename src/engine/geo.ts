/**
 * Hierarchical geographic entities. The same entity/event architecture serves every tier;
 * larger tiers are aggregations over children. Phase 1 simulates the city tier only.
 */
export type GeoLevel = 'city' | 'county' | 'state' | 'nation';

export interface GeoEntity {
  id: string; name: string; level: GeoLevel; parentId: string | null;
  population: number; businessIds: string[];
}

export interface GeoAggregate { population: number; businesses: number; entities: number }

export function aggregateGeo(entities: GeoEntity[], rootId: string): GeoAggregate {
  const byParent = new Map<string, GeoEntity[]>();
  for (const e of entities) {
    if (e.parentId) {
      const l = byParent.get(e.parentId) ?? [];
      l.push(e);
      byParent.set(e.parentId, l);
    }
  }
  const root = entities.find(e => e.id === rootId);
  if (!root) throw new Error(`unknown geo entity ${rootId}`);
  const walk = (e: GeoEntity): GeoAggregate => {
    const kids = byParent.get(e.id) ?? [];
    const own = { population: kids.length ? 0 : e.population, businesses: e.businessIds.length, entities: 1 };
    for (const k of kids) {
      const a = walk(k);
      own.population += a.population; own.businesses += a.businesses; own.entities += a.entities;
    }
    return own;
  };
  return walk(root);
}

export const GEO_TIERS: { level: GeoLevel; label: string; available: boolean; note: string }[] = [
  { level: 'city', label: 'Tier 1 - City', available: true, note: 'Fictional American city, ~100,000 residents' },
  { level: 'county', label: 'Tier 2 - County', available: false, note: 'Planned (Phase 5): same entity model, multiple municipalities' },
  { level: 'state', label: 'Tier 3 - State', available: false, note: 'Planned (Phase 5)' },
  { level: 'nation', label: 'Tier 4 - Nationwide', available: false, note: 'Planned (Phase 5)' },
];
