/**
 * K6 (company score views): pure helpers for the ranking cards, the per-type tab and the dashboard block. The company type (CW contractor, TE vendor,
 * supplier, ...) comes from the contractor performance report by party id, so the score API is not changed.
 */
export interface Scored { party_id: string; name: string; total: number | null }

export const avgTotal = (items: Scored[]): number | null => {
  const v = items.map((i) => i.total).filter((x): x is number => x !== null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};

/** The types present, with the number of companies and the average score of each, most companies first. */
export function typeSummary<T extends Scored>(items: T[], typeOf: (id: string) => string): { type: string; count: number; avg: number | null }[] {
  const by = new Map<string, T[]>();
  for (const i of items) by.set(typeOf(i.party_id), [...(by.get(typeOf(i.party_id)) ?? []), i]);
  return [...by.entries()].map(([type, list]) => ({ type, count: list.length, avg: avgTotal(list) })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

/**
 * The trades present (the specializations of a company's active teams: Tower RT, Fiber, Survey, ...), with the number of companies and their average. A company with teams
 * of two trades is counted under both. Companies with no team specialization are not in any trade tab (they stay in the type tabs and in All).
 */
export function tradeSummary<T extends Scored>(items: T[], tradesOf: (id: string) => string[]): { trade: string; count: number; avg: number | null }[] {
  const by = new Map<string, T[]>();
  for (const i of items) for (const tr of tradesOf(i.party_id)) by.set(tr, [...(by.get(tr) ?? []), i]);
  return [...by.entries()].map(([trade, list]) => ({ trade, count: list.length, avg: avgTotal(list) })).sort((a, b) => b.count - a.count || a.trade.localeCompare(b.trade));
}

/** Best first, a company without a total last. */
export const bestFirst = <T extends Scored>(items: T[]): T[] => [...items].sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.name.localeCompare(b.name));

import { rag, RAG_TONE, type RagThreshold } from './rag';

/**
 * The tone of a total. While the contractor_ranking context of Settings > RAG thresholds is on, the shared
 * engine colours it (green/amber/red); while it is off, the historic rule stands: 75 and above is plain,
 * lower is flagged, none is muted.
 */
export const scoreTone = (v: number | null, ctx?: RagThreshold | null): string => {
  if (v === null) return 'bg-card2 text-mute';
  const tone = rag(v, ctx);
  return tone === 'none' ? (v >= 75 ? 'bg-card2' : 'bg-lateBg text-lateInk') : RAG_TONE[tone];
};
