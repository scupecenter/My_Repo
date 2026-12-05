/**
 * Pure rules of GET /entities/{kind}/{id}/related (contract 0.15.904): which regions a caller may read in, and how rows turn into groups.
 * No database access here, so the rules are unit tested on their own.
 */
export const ENTITY_KINDS = ["site", "company", "task", "snag", "document", "warehouse_item", "user", "cluster", "region", "contract"] as const;
/** A region id is a small integer, every other kind is a uuid. */
export function validEntityId(kind: EntityKind, id: string): boolean {
  if (kind === "region") return /^[1-9][0-9]{0,3}$/.test(id);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
export type EntityKind = (typeof ENTITY_KINDS)[number];

export const MAX_ITEMS = 5;

/** The regions of a module view: null = every region, [] = none. */
export type Regions = number[] | null;

/** The union of two region lists (null = all wins), used where either of two modules opens the same list (Contractors or Procurement for a company). */
export function unionRegions(a: Regions, b: Regions): Regions {
  if (a === null || b === null) return null;
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

/** May a caller with these regions read a row of this region? A row with no region (global) is readable by anyone who may use the module at all. */
export function regionAllows(regions: Regions, regionId: number | null, isGlobal = false): boolean {
  if (regions === null) return true;
  if (regions.length === 0) return false;
  if (regionId === null) return isGlobal;
  return regions.includes(regionId);
}

export interface RelatedItem { id: string; title: string; state: string | null; href: string | null }
export interface RelatedGroup {
  group: string;
  register_key: string | null;
  count: number;
  truncated: boolean;
  items: RelatedItem[];
}

export interface RawRow { group: string; register_key: string | null; region_id: number | null; is_global?: boolean; item: RelatedItem }

/**
 * Rows already read (newest first) into groups: a row is kept only when `allowed` says its group may be read in its region; each group lists the first MAX_ITEMS
 * and the number of rows that passed. `capped` says the reader stopped at its row cap, so the counts are lower bounds.
 */
export function buildGroups(rows: RawRow[], allowed: (group: string, registerKey: string | null, regionId: number | null, isGlobal: boolean) => boolean, capped: boolean): RelatedGroup[] {
  const by = new Map<string, RelatedGroup>();
  for (const r of rows) {
    if (!allowed(r.group, r.register_key, r.region_id, r.is_global === true)) continue;
    const key = `${r.group}|${r.register_key ?? ""}`;
    let g = by.get(key);
    if (!g) {
      g = { group: r.group, register_key: r.register_key, count: 0, truncated: capped, items: [] };
      by.set(key, g);
    }
    g.count += 1;
    if (g.items.length < MAX_ITEMS) g.items.push(r.item);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.group.localeCompare(b.group) || (a.register_key ?? "").localeCompare(b.register_key ?? ""));
}
