/**
 * Central inbound engine (package 1, point 6): ONE field-mapping /
 * foreign-key / conflict / pagination engine every connector adopts for
 * provider -> local application, instead of per-connector copies.
 *
 * - Custom field map: admin-defined source (dot path into the provider
 *   row) -> target, with optional transform, default and FK entity.
 * - FK: a mapped value that names another entity is resolved through the
 *   caller's resolver (external id -> local id, backed by
 *   intfw_inbound_links); an unresolved FK in a batch application asks the
 *   database door to create that local entity (intfw-create placeholder,
 *   replaced by the real local id in intfw_inbound_apply) instead of
 *   rejecting the row. Never a raw external id in a local foreign key.
 * - Unmatched main row: no local_id/link is not a rejection either; the
 *   database door creates the new local entity (register record in entry
 *   state, or a site through the site-creation path) and links it.
 * - Conflict: manual (queue, apply nothing), external_wins, local_wins,
 *   newest_wins (provider/local timestamps; a tie or missing stamp is a
 *   manual conflict, never a guess).
 * - Pagination: cursor, next-link, offset and page styles followed until
 *   the provider says there is no next page. There is NO total cap (the
 *   old single-page maxResults=100 truncation is gone); a repeated cursor
 *   or next-link fails closed instead of looping forever.
 * Pure functions: persistence is the intfw_inbound_apply database door.
 */

export type InboundConflictPolicy = 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
export type InboundTransform = 'trim' | 'lower' | 'upper' | 'number' | 'boolean' | 'iso_date';

export interface InboundFieldMapEntry {
  source: string;
  target: string;
  required?: boolean;
  transform?: InboundTransform;
  /** Entity kind this value references; resolved external -> local id. */
  fk_entity?: string;
  default_value?: unknown;
}

export interface InboundRowInput {
  entity_type: string;
  external_id: string;
  local_id?: string | null;
  external_version?: string | null;
  /** Provider row, before mapping. */
  row: Record<string, unknown>;
  /** Current local snapshot for conflict comparison, when linked. */
  local?: Record<string, unknown> | null;
  provider_updated_at?: string | null;
  local_updated_at?: string | null;
}

export interface InboundRowResult {
  entity_type: string;
  external_id: string;
  local_id: string | null;
  external_version: string | null;
  status: 'applied' | 'conflict' | 'skipped' | 'rejected';
  /** Policy the database door re-checks against the stored link snapshot. */
  conflict_policy: InboundConflictPolicy;
  /** True when the database door created the local entity for this row. */
  created?: boolean;
  mapped: Record<string, unknown>;
  warnings: string[];
  error?: string;
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

/** Read a dot path (`fields.status.name`) without prototype traversal. */
export function inboundGetPath(row: Record<string, unknown>, path: string): unknown {
  let cur: unknown = row;
  for (const part of path.split('.')) {
    if (FORBIDDEN.has(part) || cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function transformValue(transform: InboundTransform | undefined, value: unknown): unknown {
  if (value === undefined || value === null || !transform) return value;
  switch (transform) {
    case 'trim': return typeof value === 'string' ? value.trim() : value;
    case 'lower': return typeof value === 'string' ? value.trim().toLowerCase() : value;
    case 'upper': return typeof value === 'string' ? value.trim().toUpperCase() : value;
    case 'number': { const n = Number(value); return Number.isFinite(n) ? n : undefined; }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 1) return true;
      if (value === 'false' || value === 0) return false;
      return undefined;
    case 'iso_date': {
      const d = new Date(String(value));
      return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
    }
    default: return value;
  }
}

/**
 * Map one provider row through the custom field map. FK values are
 * resolved with `resolveFk(entity, externalId) -> localId | null`.
 * Writes go through a Map + Object.fromEntries: a map-controlled target
 * name never assigns onto a plain object (prototype-injection safe), and
 * forbidden targets reject the row.
 */
/** Placeholder the database door replaces with a created local id. */
export const INBOUND_CREATE_PREFIX = 'intfw-create:';
export const inboundCreatePlaceholder = (entity: string, externalId: string): string =>
  `${INBOUND_CREATE_PREFIX}${entity}:${externalId}`;

export function mapInboundRow(
  fieldMap: readonly InboundFieldMapEntry[],
  row: Record<string, unknown>,
  resolveFk: (entity: string, externalId: string) => string | null,
  options: { createUnmatchedFk?: boolean } = {},
): { mapped: Record<string, unknown>; warnings: string[]; error?: string } {
  const entries = new Map<string, unknown>();
  const warnings: string[] = [];
  for (const e of fieldMap) {
    if (FORBIDDEN.has(e.target) || e.target.split('.').some((p) => FORBIDDEN.has(p))) {
      return { mapped: {}, warnings, error: `field map target "${e.target}" is not allowed` };
    }
    let value = transformValue(e.transform, inboundGetPath(row, e.source));
    if (value === undefined || value === null || value === '') {
      if (e.default_value !== undefined) value = e.default_value;
      else if (e.required) return { mapped: {}, warnings, error: `required source field "${e.source}" is missing` };
      else continue;
    }
    if (e.fk_entity) {
      const localId = resolveFk(e.fk_entity, String(value));
      if (!localId) {
        if (options.createUnmatchedFk) {
          warnings.push(`unmatched ${e.fk_entity} reference "${String(value)}" creates a new local entity`);
          entries.set(e.target, inboundCreatePlaceholder(e.fk_entity, String(value)));
          continue;
        }
        if (e.required) {
          return { mapped: {}, warnings, error: `unresolved ${e.fk_entity} reference "${String(value)}"` };
        }
        warnings.push(`unresolved ${e.fk_entity} reference "${String(value)}" mapped to null`);
        entries.set(e.target, null);
        continue;
      }
      value = localId;
    }
    entries.set(e.target, value);
  }
  return { mapped: Object.fromEntries(entries), warnings };
}

/** Decide one linked row under the configured conflict policy. */
export function inboundConflictDecision(
  policy: InboundConflictPolicy,
  input: Pick<InboundRowInput, 'local' | 'provider_updated_at' | 'local_updated_at'>,
  mapped: Record<string, unknown>,
): 'applied' | 'conflict' | 'skipped' {
  if (!input.local) return 'applied';
  const differs = Object.entries(mapped).some(([k, v]) =>
    JSON.stringify(input.local?.[k] ?? null) !== JSON.stringify(v ?? null));
  if (!differs) return 'skipped';
  switch (policy) {
    case 'external_wins': return 'applied';
    case 'local_wins': return 'skipped';
    case 'newest_wins': {
      const p = input.provider_updated_at ? Date.parse(input.provider_updated_at) : NaN;
      const l = input.local_updated_at ? Date.parse(input.local_updated_at) : NaN;
      if (Number.isNaN(p) || Number.isNaN(l) || p === l) return 'conflict';
      return p > l ? 'applied' : 'skipped';
    }
    case 'manual':
    default: return 'conflict';
  }
}

/** Apply a batch: map + FK-resolve + conflict-decide every row. */
export function applyInboundRows(
  fieldMap: readonly InboundFieldMapEntry[],
  policy: InboundConflictPolicy,
  rows: readonly InboundRowInput[],
  resolveFk: (entity: string, externalId: string) => string | null,
): InboundRowResult[] {
  return rows.map((input) => {
    const base = {
      entity_type: input.entity_type, external_id: input.external_id,
      local_id: input.local_id ?? null, external_version: input.external_version ?? null,
      conflict_policy: policy,
    };
    const { mapped, warnings, error } = mapInboundRow(fieldMap, input.row, resolveFk,
      { createUnmatchedFk: true });
    if (error) return { ...base, status: 'rejected' as const, mapped: {}, warnings, error };
    return { ...base, status: inboundConflictDecision(policy, input, mapped), mapped, warnings };
  });
}

export interface InboundPage<T> {
  items: T[];
  /** Next cursor / next-link / next offset token; null/undefined = last page. */
  next?: string | number | null;
  total?: number;
}

/**
 * Follow provider pagination to exhaustion: cursor, next-link, offset or
 * page-number styles all reduce to "fetch(token) -> {items, next}". No
 * total cap and no page cap: the provider's own next token is the only
 * stop, an empty page stops, and a repeated token fails closed (a
 * provider bug must not loop the sync forever).
 */
export async function collectInboundPages<T>(
  fetchPage: (token: string | number | null) => Promise<InboundPage<T>>,
): Promise<{ items: T[]; pages: number }> {
  const items: T[] = [];
  const seen = new Set<string>();
  let token: string | number | null = null;
  let pages = 0;
  for (;;) {
    const page = await fetchPage(token);
    pages += 1;
    items.push(...page.items);
    const next = page.next ?? null;
    if (next === null || next === '' || page.items.length === 0) break;
    if (page.total !== undefined && items.length >= page.total) break;
    const key = String(next);
    if (seen.has(key)) throw new Error(`provider pagination repeated token "${key}"; refusing to loop`);
    seen.add(key);
    token = next;
  }
  return { items, pages };
}
