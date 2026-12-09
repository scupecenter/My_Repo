/**
 * Pure rules of the impact view (contract 0.15.1100): what depends on a record before it is voided, cancelled or merged. No database access here, so the
 * rules are unit tested on their own. The view is made of the related-records readers that already exist; nothing is stored.
 */
import type { RelatedGroup, RelatedItem } from './entity-related.rules';

export interface ImpactGroup { group: string; register_key: string | null; direction: 'to' | 'from' | null; count: number; truncated: boolean; items: RelatedItem[] }
export interface Impact { total: number; truncated: boolean; has_dependents: boolean; groups: ImpactGroup[] }

/** One group of the record link reader (GET /registers/{key}/{id}/related) as an impact group. */
export interface LinkGroup { direction: string; register_key: string; field: string; total: number; capped: boolean; items: { entity_id: string; state: string; title: string }[] }

export function fromLinkGroups(groups: LinkGroup[]): ImpactGroup[] {
  return groups.map((g) => ({
    group: 'register', register_key: g.register_key, direction: g.direction === 'to' ? 'to' : 'from', count: g.total, truncated: g.capped,
    items: g.items.map((i) => ({ id: i.entity_id, title: i.title, state: i.state, href: `/registers/${g.register_key}?record=${i.entity_id}` })),
  }));
}

export function fromEntityGroups(groups: RelatedGroup[]): ImpactGroup[] {
  return groups.map((g) => ({ group: g.group, register_key: g.register_key, direction: null, count: g.count, truncated: g.truncated, items: g.items }));
}

/** The summary: the groups the caller may read, largest first, and the total. `truncated` is true when any group stopped at its row cap (the total is then a lower bound). */
export function summarise(groups: ImpactGroup[]): Impact {
  const kept = groups.filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group) || (a.register_key ?? '').localeCompare(b.register_key ?? '') || (a.direction ?? '').localeCompare(b.direction ?? ''));
  const total = kept.reduce((n, g) => n + g.count, 0);
  return { total, truncated: kept.some((g) => g.truncated), has_dependents: total > 0, groups: kept };
}
