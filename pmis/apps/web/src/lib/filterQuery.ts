import type { FilterCondition, FilterField, FilterOperator, FilterSubGroup, FilterTree, FilterValue } from '@/api/views';

/**
 * FT-31: the filter query language. One line of text (`state is open AND (due before today+7 OR site contains "RY")`) read into the
 * same AND/OR tree the filter builder edits and the server compiles, and the tree written back as text. Nothing here reaches the server
 * on its own: the parsed tree goes through the same validation and the same field whitelist as a tree built by hand, so a field the
 * caller may not see is refused exactly as before.
 * Grammar: expr = and-expr { OR and-expr }; and-expr = term { AND term }; term = ( expr ) | field op value.
 * Operators: = != < <= > >= is, is not, in (a, b), not in (a, b), contains, not contains, between a and b, in last N days, in next N days,
 * empty, not empty. A field is its key or its label (EN or AR), quoted when it has spaces. Values: "text", number, true/false,
 * 2026-12-31, today, today+7, today-3, or the label of an enum option. Two levels at most, like the builder.
 */
export type QueryResult = { tree: FilterTree; error?: undefined } | { tree?: undefined; error: { code: QueryErrorCode; at: number; detail?: string } };
export type QueryErrorCode = 'empty' | 'unexpected' | 'unknown_field' | 'bad_operator' | 'bad_value' | 'too_deep' | 'unclosed';

type Tok = { t: 'word' | 'str' | 'sym'; v: string; at: number };
type Node = { cond: FilterCondition } | { op: 'and' | 'or'; kids: Node[] };
class QErr extends Error { constructor(public code: QueryErrorCode, public at: number, public detail?: string) { super(code); } }

function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, v = '';
      while (j < s.length && s[j] !== c) { v += s[j]; j++; }
      if (j >= s.length) throw new QErr('unclosed', i);
      out.push({ t: 'str', v, at: i }); i = j + 1; continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>'].includes(two)) { out.push({ t: 'sym', v: two === '<>' ? '!=' : two, at: i }); i += 2; continue; }
    if ('()=<>,'.includes(c)) { out.push({ t: 'sym', v: c, at: i }); i++; continue; }
    let j = i;
    while (j < s.length && !/[\s()=<>,"']/.test(s[j]!) && !(s[j] === '!' && s[j + 1] === '=')) j++;
    if (j === i) throw new QErr('unexpected', i, c);
    out.push({ t: 'word', v: s.slice(i, j), at: i }); i = j;
  }
  return out;
}

const norm = (x: string) => x.trim().toLowerCase();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseQuery(text: string, fields: FilterField[]): QueryResult {
  try {
    const toks = lex(text);
    if (!toks.length) throw new QErr('empty', 0);
    let p = 0;
    const peek = () => toks[p];
    const isWord = (k: string, o = 0) => { const x = toks[p + o]; return !!x && x.t === 'word' && norm(x.v) === k; };
    const end = () => text.length;
    const take = () => { const x = toks[p]; if (!x) throw new QErr('unexpected', end()); p++; return x; };

    const find = (q: string) => fields.find((y) => norm(y.key) === q) ?? fields.find((y) => norm(y.label_en) === q || (y.label_ar && norm(y.label_ar) === q));
    const field = (): FilterField => {
      const x = toks[p];
      if (!x) throw new QErr('unexpected', end());
      if (x.t === 'sym') throw new QErr('unexpected', x.at, x.v);
      // a label may be several words ("Site code"): the longest run of words that names a field wins
      for (let n = Math.min(5, toks.length - p); n >= 1; n--) {
        const run = toks.slice(p, p + n);
        if (run.some((r) => r.t === 'sym')) continue;
        const f = find(norm(run.map((r) => r.v).join(' ')));
        if (f) { p += n; return f; }
      }
      throw new QErr('unknown_field', x.at, x.v);
    };
    const rel = (w: string): FilterValue | undefined => {
      const m = /^today(?:([+-])(\d{1,4}))?$/.exec(norm(w));
      return m ? { rel: 'today', offset: m[1] ? (m[1] === '-' ? -1 : 1) * Number(m[2]) : 0 } as FilterValue : undefined;
    };
    const one = (f: FilterField): FilterValue => {
      const x = take();
      if (x.t === 'sym') throw new QErr('bad_value', x.at, x.v);
      if (f.type === 'date') {
        const r = x.t === 'word' ? rel(x.v) : undefined;
        if (r) return r;
        if (!DATE.test(x.v)) throw new QErr('bad_value', x.at, x.v);
        return x.v;
      }
      if (f.type === 'number') { const n = Number(x.v); if (x.t !== 'word' || x.v === '' || Number.isNaN(n)) throw new QErr('bad_value', x.at, x.v); return n; }
      if (f.type === 'bool') {
        const b = norm(x.v);
        if (['true', 'yes', '1'].includes(b)) return true;
        if (['false', 'no', '0'].includes(b)) return false;
        throw new QErr('bad_value', x.at, x.v);
      }
      if (f.type === 'enum' && f.options?.length) {
        const q = norm(x.v);
        const o = f.options.find((y) => norm(String(y.value)) === q) ?? f.options.find((y) => norm(y.label_en) === q || (y.label_ar && norm(y.label_ar) === q));
        if (!o) throw new QErr('bad_value', x.at, x.v);
        return o.value as FilterValue;
      }
      return x.v;
    };
    const pick = (f: FilterField, cands: FilterOperator[], at: number, word: string): FilterOperator => {
      const op = cands.find((c) => f.operators.includes(c));
      if (!op) throw new QErr('bad_operator', at, word);
      return op;
    };
    const cond = (): FilterCondition => {
      const f = field();
      const x = take();
      const w = x.t === 'word' ? norm(x.v) : x.v;
      let op: FilterOperator;
      const eq = (c: FilterOperator[]) => pick(f, c, x.at, w);
      if (w === '=' || w === 'is' && !isWord('not')) op = eq(['is', 'eq']);
      else if (w === '!=' || w === 'is' && isWord('not')) { if (w === 'is') p++; if (isWord('empty')) { p++; return { field: f.key, operator: eq(['not_empty']) }; } op = eq(['is_not', 'ne']); }
      else if (w === '<') op = eq(['lt', 'before']);
      else if (w === '<=') op = eq(['lte', 'before']);
      else if (w === '>') op = eq(['gt', 'after']);
      else if (w === '>=') op = eq(['gte', 'after']);
      else if (w === 'before') op = eq(['before']);
      else if (w === 'after') op = eq(['after']);
      else if (w === 'contains') op = eq(['contains']);
      else if (w === 'empty') return { field: f.key, operator: eq(['empty']) };
      else if (w === 'not' && isWord('empty')) { p++; return { field: f.key, operator: eq(['not_empty']) }; }
      else if (w === 'not' && isWord('contains')) { p++; op = eq(['not_contains']); }
      else if (w === 'not' && isWord('in')) { p++; op = eq(['not_in']); }
      else if (w === 'in' && isWord('last')) { p++; op = eq(['in_last_days']); }
      else if (w === 'in' && isWord('next')) { p++; op = eq(['in_next_days']); }
      else if (w === 'in') op = eq(['in']);
      else if (w === 'between') op = eq(['between']);
      else throw new QErr('bad_operator', x.at, x.v);
      if (op === 'in' || op === 'not_in') {
        if (peek()?.v === '(') p++;
        const vals: FilterValue[] = [one(f)];
        while (peek()?.v === ',') { p++; vals.push(one(f)); }
        if (toks[p - 1] && peek()?.v === ')') p++;
        return { field: f.key, operator: op, value: vals as FilterCondition['value'] };
      }
      if (op === 'between') {
        const a = one(f);
        if (!isWord('and')) throw new QErr('unexpected', peek()?.at ?? end());
        p++;
        return { field: f.key, operator: op, value: [a, one(f)] as FilterCondition['value'] };
      }
      if (op === 'in_last_days' || op === 'in_next_days') {
        const n = take(); const d = Number(n.v);
        if (!Number.isInteger(d) || d < 0 || d > 3650) throw new QErr('bad_value', n.at, n.v);
        if (isWord('days') || isWord('day')) p++;
        return { field: f.key, operator: op, value: d };
      }
      return { field: f.key, operator: op, value: one(f) };
    };
    const orE = (): Node => {
      const kids = [andE()];
      while (isWord('or')) { p++; kids.push(andE()); }
      return kids.length === 1 ? kids[0]! : { op: 'or', kids };
    };
    const andE = (): Node => {
      const kids = [term()];
      while (isWord('and')) { p++; kids.push(term()); }
      return kids.length === 1 ? kids[0]! : { op: 'and', kids };
    };
    const term = (): Node => {
      if (peek()?.v === '(' && peek()?.t === 'sym') {
        const open = take();
        const n = orE();
        if (peek()?.v !== ')') throw new QErr('unclosed', open.at);
        p++;
        return n;
      }
      return { cond: cond() };
    };
    const ast = orE();
    if (p < toks.length) throw new QErr('unexpected', toks[p]!.at, toks[p]!.v);
    return { tree: toTree(ast) };
  } catch (e) {
    if (e instanceof QErr) return { error: { code: e.code, at: e.at, detail: e.detail } };
    throw e;
  }
}

function toTree(n: Node): FilterTree {
  if ('cond' in n) return { op: 'and', items: [n.cond] };
  const items: (FilterCondition | FilterSubGroup)[] = [];
  const add = (k: Node) => {
    if ('cond' in k) { items.push(k.cond); return; }
    if (k.op === n.op) { k.kids.forEach(add); return; }
    const flat: FilterCondition[] = [];
    const collect = (z: Node) => { if ('cond' in z) flat.push(z.cond); else if (z.op === k.op) z.kids.forEach(collect); else throw new QErr('too_deep', 0); };
    k.kids.forEach(collect);
    items.push({ op: k.op, items: flat });
  };
  n.kids.forEach(add);
  return { op: n.op, items };
}

const q = (s: string) => (/^[A-Za-z0-9_:.-]+$/.test(s) ? s : `"${s.replace(/"/g, "'")}"`);
const val = (v: FilterValue | undefined): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') { const o = (v as { offset?: number }).offset ?? 0; return o === 0 ? 'today' : o > 0 ? `today+${o}` : `today${o}`; }
  if (typeof v === 'string') return q(v);
  return String(v);
};
const SYM: Partial<Record<FilterOperator, string>> = { is: '=', eq: '=', is_not: '!=', ne: '!=', lt: '<', lte: '<=', gt: '>', gte: '>=', contains: 'contains', not_contains: 'not contains', before: 'before', after: 'after', empty: 'empty', not_empty: 'not empty' };
export function formatCondition(c: FilterCondition): string {
  const f = q(c.field), o = c.operator;
  if (o === 'empty' || o === 'not_empty') return `${f} ${SYM[o]}`;
  if (o === 'in' || o === 'not_in') return `${f} ${o === 'in' ? 'in' : 'not in'} (${(Array.isArray(c.value) ? c.value : []).map((x) => val(x as FilterValue)).join(', ')})`;
  if (o === 'between') { const v = Array.isArray(c.value) ? c.value : []; return `${f} between ${val(v[0] as FilterValue)} and ${val(v[1] as FilterValue)}`; }
  if (o === 'in_last_days' || o === 'in_next_days') return `${f} in ${o === 'in_last_days' ? 'last' : 'next'} ${Number(c.value)} days`;
  return `${f} ${SYM[o] ?? o} ${val(c.value as FilterValue)}`;
}
export function formatQuery(tree: FilterTree): string {
  const word = tree.op === 'and' ? ' AND ' : ' OR ';
  return tree.items.map((it) => ('items' in it && Array.isArray((it as FilterSubGroup).items) ? `(${(it as FilterSubGroup).items.map(formatCondition).join(it.op === 'and' ? ' AND ' : ' OR ')})` : formatCondition(it as FilterCondition))).join(word);
}
