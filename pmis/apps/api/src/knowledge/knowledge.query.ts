/** FT2-16: the query of the knowledge base (the lessons of the Lessons Learned register), parsed and checked without a database. */
export interface LessonQuery {
  q: string;
  category: string | null;
  siteId: string | null;
  offset: number;
  /** null: the page size of Settings */
  limit: number | null;
}

export type LessonQueryError = { path: string; message: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: unknown): string | undefined => (Array.isArray(v) ? (v[0] as string | undefined) : (v as string | undefined));

export function parseLessonQuery(raw: Record<string, unknown>): { ok: true; value: LessonQuery } | { ok: false; errors: LessonQueryError[] } {
  const errors: LessonQueryError[] = [];
  const q = (first(raw['q']) ?? '').trim();
  if (q.length > 100) errors.push({ path: '/q', message: 'q is 0 to 100 characters.' });
  const catRaw = (first(raw['category']) ?? '').trim();
  if (catRaw !== '' && !/^[A-Za-z0-9_-]{1,60}$/.test(catRaw)) errors.push({ path: '/category', message: 'A category code.' });
  const siteRaw = (first(raw['site_id']) ?? '').trim();
  if (siteRaw !== '' && !UUID.test(siteRaw)) errors.push({ path: '/site_id', message: 'A site id.' });
  const offRaw = first(raw['offset']);
  const offset = offRaw === undefined || offRaw === '' ? 0 : Number(offRaw);
  if (!Number.isInteger(offset) || offset < 0 || offset > 5000) errors.push({ path: '/offset', message: 'offset is 0 to 5000.' });
  const limRaw = first(raw['limit']);
  const limit = limRaw === undefined || limRaw === '' ? null : Number(limRaw);
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 50)) errors.push({ path: '/limit', message: 'limit is 1 to 50.' });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { q, category: catRaw || null, siteId: siteRaw || null, offset, limit } };
}

export interface KnowledgeConfig { only_approved: boolean; page_size: number }

/** The Settings group `knowledge` (migration 8603); a missing key falls back to its catalogue default. */
export function knowledgeConfigOf(items: { key: string; value: unknown }[]): KnowledgeConfig {
  const oa = items.find((i) => i.key === 'knowledge.only_approved')?.value;
  const ps = items.find((i) => i.key === 'knowledge.page_size')?.value;
  return { only_approved: oa !== false, page_size: typeof ps === 'number' && ps >= 5 && ps <= 50 ? ps : 20 };
}

/** A text from a record's data, trimmed; null when it is not a text or is empty. */
export function textOf(data: unknown, key: string): string | null {
  if (!data || typeof data !== 'object') return null;
  const v = (data as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
