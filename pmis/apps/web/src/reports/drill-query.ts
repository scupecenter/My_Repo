/**
 * Advanced drill-down — the visual query editor and cross-filtering (combined proposal v2, C1-4).
 *
 * A drill query is picked visually, never written as SQL: columns, filters, sort and limit, all
 * restricted to the report's own sources. The query always runs over the report's own register —
 * there is no source to pick — through the register read path (module view, regions, row security,
 * latest version), with a strict row limit and an execution timeout. A free SQL editor is rejected
 * by design: this module is the whole language.
 *
 * Filters are triples {field, op, value}: the field is a column of the report (never a calc:
 * column — a computed value cannot be filtered in the database, it is evaluated after the read),
 * the operator is one of = != < <= > >= contains in is_empty is_not_empty, and the value is a
 * plain JSON value (a list for `in`, none for is_empty / is_not_empty).
 *
 * Cross-filters are the same triples: clicking a value in the report adds one, the active filters
 * are shown in a bar with a remove button per filter, they are synced in the URL (so a filtered
 * report can be shared), and named sets of them are saved per user in the report's view state.
 */

export type DrillFilterOp = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'contains' | 'in' | 'is_empty' | 'is_not_empty';

export interface DrillFilter {
  field: string;
  op: DrillFilterOp;
  value?: unknown;
}

export interface DrillQuery {
  columns: string[];
  filters?: DrillFilter[];
  sort?: { field: string; dir: 'asc' | 'desc' };
  limit?: number;
}

export const DRILL_FILTER_OPS: DrillFilterOp[] = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'is_empty', 'is_not_empty'];
export const DRILL_ROW_LIMIT_DEFAULT = 100;
export const DRILL_ROW_LIMIT_MAX = 500;
export const DRILL_TIMEOUT_MS_DEFAULT = 10000;
export const DRILL_MAX_DEPTH = 2;

/** The operators that need a value, and the one that needs a list. */
const NEEDS_VALUE: DrillFilterOp[] = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'in'];

/** What a column code is for the query compiler: a fixed column, a register field, a custom field, or a calculated field. */
export function drillFieldKind(code: string): 'fixed' | 'field' | 'custom' | 'calculated' {
  if (code.startsWith('calc:')) return 'calculated';
  if (code.startsWith('cf:')) return 'custom';
  if (code === 'site_code' || code === 'region' || code === 'record_type' || code === 'state') return 'fixed';
  return 'field';
}

function checkFilters(
  filters: unknown,
  columns: string[],
  calcSlugs: string[],
  errors: string[],
): void {
  if (filters === undefined) return;
  if (!Array.isArray(filters)) { errors.push('Filters must be a list.'); return; }
  for (const f of filters as Record<string, unknown>[]) {
    if (typeof f !== 'object' || f === null) { errors.push('Each filter needs a field, an operator and a value.'); continue; }
    const field = typeof f.field === 'string' ? f.field : '';
    const op = typeof f.op === 'string' ? f.op : '';
    if (!field) errors.push('Each filter needs a field.');
    else if (field.startsWith('calc:')) errors.push(`A calculated field cannot be filtered: ${field}.`);
    else if (!columns.includes(field)) errors.push(`Unknown column: ${field}.`);
    if (!(DRILL_FILTER_OPS as string[]).includes(op)) errors.push(`Unknown filter operator: ${op}.`);
    else if (NEEDS_VALUE.includes(op as DrillFilterOp) && !('value' in f)) errors.push(`Filter on ${field} needs a value.`);
    else if (op === 'in' && !Array.isArray(f.value)) errors.push('The "in" operator needs a list of values.');
  }
  void calcSlugs;
}

/**
 * Checks a visual drill query against a report: columns the caller may read (calc: columns are
 * allowed as display columns — they are evaluated after the read — but never as a filter or a
 * sort), filters with known operators, a sort on a selected column, a limit of 1..500.
 * The database checks the same again before anything is saved or run.
 */
export function validateDrillQuery(
  query: unknown,
  columns: string[],
  calcSlugs: string[] = [],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    return { valid: false, errors: ['A query must be an object.'] };
  }
  const q = query as Record<string, unknown>;
  if (!Array.isArray(q.columns) || q.columns.length === 0) {
    errors.push('A query needs at least one column.');
  } else {
    const seen = new Set<string>();
    for (const c of q.columns as unknown[]) {
      if (typeof c !== 'string') { errors.push('Each column must be a code.'); continue; }
      if (seen.has(c)) errors.push('A column is listed twice.');
      seen.add(c);
      if (c.startsWith('calc:')) {
        if (!calcSlugs.includes(c.slice(5))) errors.push(`Unknown calculated field: ${c}.`);
      } else if (!columns.includes(c)) {
        errors.push(`Unknown column: ${c}.`);
      }
    }
  }
  checkFilters(q.filters, columns, calcSlugs, errors);
  if (q.sort !== undefined && q.sort !== null) {
    if (typeof q.sort !== 'object' || Array.isArray(q.sort)) {
      errors.push('Sort must be an object.');
    } else {
      const sort = q.sort as Record<string, unknown>;
      const field = typeof sort.field === 'string' ? sort.field : '';
      if (field.startsWith('calc:')) errors.push('A calculated field cannot be sorted in the database.');
      else if (Array.isArray(q.columns) && !q.columns.includes(field)) errors.push('Sort needs a selected column.');
      if (sort.dir !== 'asc' && sort.dir !== 'desc') errors.push('Sort direction is asc or desc.');
    }
  }
  if (q.limit !== undefined && q.limit !== null) {
    if (typeof q.limit !== 'number' || !Number.isInteger(q.limit) || q.limit < 1 || q.limit > DRILL_ROW_LIMIT_MAX) {
      errors.push(`The row limit is 1 to ${DRILL_ROW_LIMIT_MAX}.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Checks cross-filter triples against a report's readable columns. */
export function validateCrossFilters(filters: unknown, columns: string[]): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  checkFilters(filters, columns, [], errors);
  return { valid: errors.length === 0, errors };
}

/** The row limit a query runs with: the query's limit, else the report's default, capped at the max. */
export function drillQueryLimit(query: DrillQuery, defaultLimit: number = DRILL_ROW_LIMIT_DEFAULT): number {
  const limit = query.limit ?? defaultLimit;
  return Math.min(Math.max(1, Math.floor(limit)), DRILL_ROW_LIMIT_MAX);
}

/** Cross-filters as one URL value (encodeURIComponent of JSON — the same in Node and in the browser). */
export function encodeCrossFilters(filters: DrillFilter[]): string {
  return encodeURIComponent(JSON.stringify(filters));
}

/** Reads cross-filters back from a URL value; null when the value is not a filter list. */
export function decodeCrossFilters(value: string | null | undefined): DrillFilter[] | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(value));
    if (!Array.isArray(parsed)) return null;
    for (const f of parsed as Record<string, unknown>[]) {
      if (typeof f !== 'object' || f === null || typeof f.field !== 'string' || typeof f.op !== 'string') return null;
    }
    return parsed as DrillFilter[];
  } catch {
    return null;
  }
}

/** Adds a cross-filter, replacing one on the same field and operator (clicking a value twice does not stack it). */
export function addCrossFilter(filters: DrillFilter[], next: DrillFilter): DrillFilter[] {
  return [...filters.filter((f) => !(f.field === next.field && f.op === next.op)), next];
}

/** Removes one cross-filter (the active-filter bar's remove button per filter). */
export function removeCrossFilter(filters: DrillFilter[], field: string, op: DrillFilterOp): DrillFilter[] {
  return filters.filter((f) => !(f.field === field && f.op === op));
}

/**
 * A drill-down breadcrumb (report -> record -> linked record, at most 2 levels so a record can
 * never loop back to itself). Each level keeps the report's filters, so opening a linked record
 * never loses the report it came from.
 */
export interface DrillCrumb {
  level: number;
  label: string;
  kind: string;
  id: string;
  /** The report this drill-down started from (null below the report level). */
  reportId: string | null;
}

export function drillBreadcrumb(reportName: string, reportId: string, trail: { label: string; kind: string; id: string }[]): DrillCrumb[] {
  const crumbs: DrillCrumb[] = [{ level: 0, label: reportName, kind: 'report', id: reportId, reportId }];
  trail.slice(0, DRILL_MAX_DEPTH).forEach((t, i) => {
    crumbs.push({ level: i + 1, label: t.label, kind: t.kind, id: t.id, reportId });
  });
  return crumbs;
}
