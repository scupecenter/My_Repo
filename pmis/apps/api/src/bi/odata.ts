/**
 * Read-only OData v4 helpers of the BI feed (migration 1701, docs/spec/bi-feed.md): the query options $top, $skip, $select, $orderby, $count and a $filter subset,
 * the service document and $metadata. Pure functions over rows already read under the caller's rights, so nothing here touches the database.
 * $filter supports: eq ne gt ge lt le, and or not, parentheses, string / number / Edm.Date (yyyy-mm-dd, compares the date part) / true / false / null literals, and contains / startswith / endswith.
 * Anything else answers 400 with the option named, never a silently ignored option.
 */
import type { BiColumn } from './bi-dataset-source';

export class ODataError extends Error {
  constructor(public readonly option: string, message: string) { super(message); }
}

export interface ODataQuery { top?: number; skip: number; select?: string[]; orderby: { col: string; dir: 'asc' | 'desc' }[]; count: boolean; filter?: FNode }

export type FNode =
  | { t: 'or' | 'and'; a: FNode; b: FNode } | { t: 'not'; a: FNode }
  | { t: 'cmp'; op: 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le'; col: string; v: string | number | boolean | null | { d: string } }
  | { t: 'fn'; fn: 'contains' | 'startswith' | 'endswith'; col: string; v: string };

const KNOWN = new Set(['$top', '$skip', '$select', '$orderby', '$count', '$filter', '$format']);

export function parseQuery(raw: Record<string, unknown>, columns: BiColumn[], maxTop: number): ODataQuery {
  const codes = new Set(columns.map((c) => c.code));
  for (const k of Object.keys(raw)) if (k.startsWith('$') && !KNOWN.has(k)) throw new ODataError(k, `The query option ${k} is not supported.`);
  const one = (k: string): string | undefined => { const v = raw[k]; return typeof v === 'string' ? v : undefined; };
  const int = (k: string): number | undefined => {
    const v = one(k); if (v === undefined) return undefined;
    if (!/^\d{1,9}$/.test(v)) throw new ODataError(k, `${k} is a non-negative whole number.`);
    return Number(v);
  };
  const top = int('$top'); const skip = int('$skip') ?? 0;
  const col = (c: string, opt: string) => { if (!codes.has(c)) throw new ODataError(opt, `Unknown property ${c}.`); return c; };
  const sel = one('$select');
  const select = sel && sel.trim() !== '*' ? sel.split(',').map((x) => col(x.trim(), '$select')) : undefined;
  const ord = one('$orderby');
  const orderby = ord ? ord.split(',').map((p) => { const [c, d, ...rest] = p.trim().split(/\s+/); if (rest.length || (d && d !== 'asc' && d !== 'desc')) throw new ODataError('$orderby', 'Bad $orderby.'); return { col: col(c ?? '', '$orderby'), dir: (d ?? 'asc') as 'asc' | 'desc' }; }) : [];
  const cnt = one('$count');
  if (cnt !== undefined && cnt !== 'true' && cnt !== 'false') throw new ODataError('$count', '$count is true or false.');
  const f = one('$filter');
  return { top: top === undefined ? undefined : Math.min(top, maxTop), skip, select, orderby, count: cnt === 'true', filter: f ? parseFilter(f, codes) : undefined };
}

type Tok = { k: 'id' | 'str' | 'num' | 'date' | 'sym'; v: string };
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/;
function lex(s: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  while (i < s.length) {
    const ch = s[i] as string;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "'") { let v = ''; i++; for (;;) { if (i >= s.length) throw new ODataError('$filter', 'Unterminated string.'); if (s[i] === "'") { if (s[i + 1] === "'") { v += "'"; i += 2; continue; } i++; break; } v += s[i]; i++; } out.push({ k: 'str', v }); continue; }
    const dt = DATE_RE.exec(s.slice(i));
    if (dt) { out.push({ k: 'date', v: dt[0] }); i += dt[0].length; continue; }
    const num = /^-?\d+(\.\d+)?/.exec(s.slice(i));
    if (num) { out.push({ k: 'num', v: num[0] }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ k: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('(),'.includes(ch)) { out.push({ k: 'sym', v: ch }); i++; continue; }
    throw new ODataError('$filter', `Unexpected character ${ch}.`);
  }
  return out;
}

/** A $filter longer than this is refused with a 400: the length bounds the nesting, so a reader cannot make the parser or the matcher recurse until the process fails. */
export const MAX_FILTER_CHARS = 2000;

export function parseFilter(src: string, codes: Set<string>): FNode {
  if (src.length > MAX_FILTER_CHARS) throw new ODataError('$filter', `The filter is longer than ${MAX_FILTER_CHARS} characters.`);
  const t = lex(src); let p = 0;
  const peek = () => t[p]; const next = () => t[p++];
  const isId = (v: string) => peek()?.k === 'id' && peek()?.v === v;
  const col = (): string => { const x = next(); if (!x || x.k !== 'id' || !codes.has(x.v)) throw new ODataError('$filter', `Unknown property ${x?.v ?? ''}.`); return x.v; };
  const lit = (): string | number | boolean | null | { d: string } => {
    const x = next(); if (!x) throw new ODataError('$filter', 'A value is missing.');
    if (x.k === 'str') return x.v; if (x.k === 'num') return Number(x.v); if (x.k === 'date') return { d: x.v };
    if (x.k === 'id' && x.v === 'true') return true; if (x.k === 'id' && x.v === 'false') return false; if (x.k === 'id' && x.v === 'null') return null;
    throw new ODataError('$filter', `Bad value ${x.v}.`);
  };
  const sym = (v: string) => { const x = next(); if (!x || x.k !== 'sym' || x.v !== v) throw new ODataError('$filter', `Expected ${v}.`); };
  const prim = (): FNode => {
    if (peek()?.k === 'sym' && peek()?.v === '(') { next(); const n = or(); sym(')'); return n; }
    if (isId('not')) { next(); return { t: 'not', a: prim() }; }
    const x = peek();
    if (x?.k === 'id' && (x.v === 'contains' || x.v === 'startswith' || x.v === 'endswith')) {
      next(); sym('('); const c = col(); sym(','); const v = lit(); sym(')');
      if (typeof v !== 'string') throw new ODataError('$filter', `${x.v} takes a string.`);
      return { t: 'fn', fn: x.v, col: c, v };
    }
    const c = col(); const op = next();
    if (!op || op.k !== 'id' || !['eq', 'ne', 'gt', 'ge', 'lt', 'le'].includes(op.v)) throw new ODataError('$filter', 'Expected a comparison.');
    return { t: 'cmp', op: op.v as 'eq', col: c, v: lit() };
  };
  const and = (): FNode => { let a = prim(); while (isId('and')) { next(); a = { t: 'and', a, b: prim() }; } return a; };
  const or = (): FNode => { let a = and(); while (isId('or')) { next(); a = { t: 'or', a, b: and() }; } return a; };
  const n = or();
  if (p < t.length) throw new ODataError('$filter', 'Unexpected text after the expression.');
  return n;
}

type Row = Record<string, unknown>;
const cmp = (a: unknown, b: unknown): number => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? '')));
export function matches(n: FNode, r: Row): boolean {
  switch (n.t) {
    case 'and': return matches(n.a, r) && matches(n.b, r);
    case 'or': return matches(n.a, r) || matches(n.b, r);
    case 'not': return !matches(n.a, r);
    case 'fn': { const s = String(r[n.col] ?? '').toLowerCase(); const v = n.v.toLowerCase(); return n.fn === 'contains' ? s.includes(v) : n.fn === 'startswith' ? s.startsWith(v) : s.endsWith(v); }
    case 'cmp': {
      const x = r[n.col] ?? null;
      if (n.v === null) return n.op === 'eq' ? x === null : n.op === 'ne' ? x !== null : false;
      if (x === null) return n.op === 'ne';
      // an Edm.Date literal compares the date part only, so a datetime row value is cut to its first ten characters
      const c = typeof n.v === 'object' ? cmp(String(x).slice(0, 10), n.v.d) : typeof n.v === 'number' ? cmp(Number(x), n.v) : cmp(String(x), String(n.v));
      return n.op === 'eq' ? c === 0 : n.op === 'ne' ? c !== 0 : n.op === 'gt' ? c > 0 : n.op === 'ge' ? c >= 0 : n.op === 'lt' ? c < 0 : c <= 0;
    }
  }
}

/** Applies $filter, $orderby, $skip, $top and $select to the rows. `total` is the count after $filter (for $count); `more` says a next page exists. */
export function applyQuery(rows: Row[], q: ODataQuery): { rows: Row[]; total: number; more: boolean } {
  let r = q.filter ? rows.filter((x) => matches(q.filter as FNode, x)) : rows.slice();
  const total = r.length;
  if (q.orderby.length) r = r.sort((a, b) => { for (const o of q.orderby) { const c = cmp(a[o.col], b[o.col]); if (c) return o.dir === 'asc' ? c : -c; } return 0; });
  const end = q.top === undefined ? r.length : q.skip + q.top;
  const page = r.slice(q.skip, end);
  const more = end < r.length;
  const keys = q.select;
  return { rows: keys ? page.map((x) => Object.fromEntries(keys.map((k) => [k, x[k] ?? null]))) : page, total, more };
}

const NS = 'Gsdn.Bi';
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const edm = (k: BiColumn['kind']) => (k === 'number' ? 'Edm.Double' : k === 'date' ? 'Edm.Date' : 'Edm.String');

/** $metadata (CSDL XML, OData 4.0): one entity set per dataset, each with a synthetic Int32 key `row_id` (the position in the result; stable only inside one run). */
export function metadataXml(sets: { key: string; columns: BiColumn[] }[]): string {
  const types = sets.map((s) => `      <EntityType Name="${xml(s.key)}"><Key><PropertyRef Name="row_id"/></Key><Property Name="row_id" Type="Edm.Int32" Nullable="false"/>${s.columns.filter((c) => c.code !== 'row_id').map((c) => `<Property Name="${xml(c.code)}" Type="${edm(c.kind)}"/>`).join('')}</EntityType>`).join('\n');
  const esets = sets.map((s) => `        <EntitySet Name="${xml(s.key)}" EntityType="${NS}.${xml(s.key)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">\n  <edmx:DataServices>\n    <Schema Namespace="${NS}" xmlns="http://docs.oasis-open.org/odata/ns/edm">\n${types}\n      <EntityContainer Name="Container">\n${esets}\n      </EntityContainer>\n    </Schema>\n  </edmx:DataServices>\n</edmx:Edmx>`;
}

export function serviceDocument(base: string, keys: string[]) {
  return { '@odata.context': `${base}/$metadata`, value: keys.map((k) => ({ name: k, kind: 'EntitySet', url: k })) };
}
