// A text formula over the number columns of a register, such as `(price*qty)-discount` or `round(total/count, 2)`, turned into the expression tree the API stores.
// Operators: + - * / and parentheses. Functions: min(a,b,...), max(a,b,...), round(x) or round(x, digits). Names are column codes. Limits match the database: 40 parts, 6 levels.
// Wider formulas (4219): text "abc" and dates date("2026-12-01") are values too; tests are = != > >= < <= and and(), or(), not(); if(test, a, b) chooses; functions abs(x), len(t), lower(t),
// concat(t, ...), add_days(d, n), days_between(from, to), year(d), month(d), day(d), dow(d). Types come from the columns; the result of the whole formula must be a number.
// Aliases (from #3133): length(t) = len(t), date_add(d, n) = add_days(d, n), date_diff(a, b) = a minus b in days.
// More text and date (ported from #3133): upper(t), trim(t), left(t, n), right(t, n), substr(t, from, count), today(). A linked record's field: link(link_field, source_field), typed from the linked register.
export type VType = 'number' | 'text' | 'date';
export type Op = 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'round' | 'abs' | 'days_between' | 'date_part' | 'len' | 'add_days' | 'concat' | 'lower' | 'length' | 'date_add' | 'date_diff' | 'upper' | 'trim' | 'left' | 'right' | 'substr' | 'today' | 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'and' | 'or' | 'not' | 'if';
export type ExprNode = { field: string } | { const: number | string } | { date: string } | { link: { field: string; source: string } } | { op: Op; args: ExprNode[]; digits?: number; part?: 'year' | 'month' | 'day' | 'dow'; as?: VType };
export type ParseResult = { ok: true; expr: ExprNode } | { ok: false; error: 'empty' | 'syntax' | 'unknown_column' | 'too_big' | 'type'; detail?: string };

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'sym'; v: string };

function lex(src: string): Tok[] | null {
  const out: Tok[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|"([^"]{0,200})"|(>=|<=|!=|[-+*/(),=<>]))/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return null;
    out.push(m[1] !== undefined ? { t: 'num', v: Number(m[1]) } : m[2] !== undefined ? { t: 'id', v: m[2] } : m[3] !== undefined ? { t: 'str', v: m[3] } : { t: 'sym', v: m[4] });
    i = re.lastIndex;
  }
  return out;
}

export function size(n: ExprNode): number { return 1 + ('args' in n ? n.args.reduce((s, a) => s + size(a), 0) : 0); }
export function depth(n: ExprNode): number { return 1 + ('args' in n ? Math.max(0, ...n.args.map(depth)) : 0); }

const NUM_FN: Record<string, Op> = { abs: 'abs', min: 'min', max: 'max' };
const ARITY: Record<string, [number, number]> = { abs: [1, 1], min: [2, 8], max: [2, 8], len: [1, 1], length: [1, 1], date_add: [2, 2], date_diff: [2, 2], lower: [1, 1], upper: [1, 1], trim: [1, 1], left: [2, 2], right: [2, 2], substr: [3, 3], today: [0, 0], concat: [2, 8], add_days: [2, 2], days_between: [2, 2], year: [1, 1], month: [1, 1], day: [1, 1], dow: [1, 1], and: [2, 8], or: [2, 8], not: [1, 1], if: [3, 3], date: [1, 1], round: [1, 2] };
const CMP: Record<string, Op> = { '=': 'eq', '!=': 'ne', '>': 'gt', '>=': 'ge', '<': 'lt', '<=': 'le' };

/** The type of a part (bool for a test), or null when the parts do not fit. */
export function typeOf(n: ExprNode, types: Record<string, VType>): VType | 'bool' | null {
  if ('field' in n) return types[n.field] ?? null;
  if ('const' in n) return typeof n.const === 'number' ? 'number' : 'text';
  if ('date' in n) return 'date';
  if ('link' in n) return types[linkKey(n.link.field, n.link.source)] ?? null;
  const t = n.args.map((a) => typeOf(a, types));
  if (t.some((x) => x === null)) return null;
  const all = (k: string) => t.every((x) => x === k);
  switch (n.op) {
    case 'add': case 'sub': case 'mul': case 'div': case 'min': case 'max': case 'round': case 'abs': return all('number') ? 'number' : null;
    case 'days_between': case 'date_diff': return t[0] === 'date' && t[1] === 'date' ? 'number' : null;
    case 'date_part': return t[0] === 'date' ? 'number' : null;
    case 'len': case 'length': return t[0] === 'text' ? 'number' : null;
    case 'add_days': case 'date_add': return t[0] === 'date' && t[1] === 'number' ? 'date' : null;
    case 'concat': case 'lower': case 'upper': case 'trim': return all('text') ? 'text' : null;
    case 'left': case 'right': return t[0] === 'text' && t[1] === 'number' ? 'text' : null;
    case 'substr': return t[0] === 'text' && t[1] === 'number' && t[2] === 'number' ? 'text' : null;
    case 'today': return 'date';
    case 'eq': case 'ne': case 'gt': case 'ge': case 'lt': case 'le': return t[0] === t[1] && t[0] !== 'bool' ? 'bool' : null;
    case 'and': case 'or': case 'not': return all('bool') ? 'bool' : null;
    case 'if': return t[0] === 'bool' && t[1] === t[2] && t[1] !== 'bool' ? (t[1] as VType) : null;
  }
  return null;
}

/** The key under which the type of a link part is given: `link:<link field>.<source field>`. */
export const linkKey = (field: string, source: string) => `link:${field}.${source}`;

export function parseFormula(src: string, codes: string[], types?: Record<string, VType>): ParseResult {
  if (!src.trim()) return { ok: false, error: 'empty' };
  const ty: Record<string, VType> = types ?? Object.fromEntries(codes.map((c) => [c, 'number' as VType]));
  const toks = lex(src);
  if (!toks || !toks.length) return { ok: false, error: 'syntax' };
  let p = 0;
  let bad: ParseResult | null = null;
  const fail = (error: 'syntax' | 'unknown_column' | 'type', detail?: string): never => { bad = { ok: false, error, detail }; throw new Error(error); };
  const peek = () => toks[p];
  const eat = (v: string) => { const k = toks[p]; if (k && k.t === 'sym' && k.v === v) { p += 1; return true; } return false; };
  const bin = (op: 'add' | 'sub' | 'mul' | 'div', a: ExprNode, b: ExprNode): ExprNode => ({ op, args: [a, b] });

  const cmp = (): ExprNode => {
    const l = expr();
    const k = peek();
    if (k && k.t === 'sym' && CMP[k.v]) {
      p += 1;
      const r = expr();
      const lt = typeOf(l, ty), rt = typeOf(r, ty);
      if (!lt || lt === 'bool' || lt !== rt) return fail('type', k.v);
      return { op: CMP[k.v], as: lt, args: [l, r] };
    }
    return l;
  };
  const expr = (): ExprNode => {
    let l = term();
    for (;;) { if (eat('+')) l = bin('add', l, term()); else if (eat('-')) l = bin('sub', l, term()); else return l; }
  };
  const term = (): ExprNode => {
    let l = unary();
    for (;;) { if (eat('*')) l = bin('mul', l, unary()); else if (eat('/')) l = bin('div', l, unary()); else return l; }
  };
  const unary = (): ExprNode => (eat('-') ? bin('sub', { const: 0 }, unary()) : atom());
  const call = (name: string): ExprNode => {
    const args: ExprNode[] = [];
    if (!eat(')')) {
      args.push(cmp());
      while (eat(',')) args.push(cmp());
      if (!eat(')')) fail('syntax');
    }
    const [lo, hi] = ARITY[name];
    if (args.length < lo || args.length > hi) return fail('syntax', name);
    if (name === 'round') {
      if (args.length === 1) return { op: 'round', args, digits: 0 };
      const d = args[1];
      if (!('const' in d) || typeof d.const !== 'number' || !Number.isInteger(d.const) || d.const < 0 || d.const > 6) return fail('syntax', 'round');
      return { op: 'round', args: [args[0]], digits: d.const };
    }
    if (name === 'date') {
      const a = args[0];
      if (!('const' in a) || typeof a.const !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.const)) return fail('syntax', 'date');
      return { date: a.const };
    }
    if (name === 'year' || name === 'month' || name === 'day' || name === 'dow') return { op: 'date_part', part: name, args };
    return { op: (NUM_FN[name] ?? name) as Op, args };
  };
  const atom = (): ExprNode => {
    const k = peek();
    if (!k) return fail('syntax');
    p += 1;
    if (k.t === 'num') return { const: k.v };
    if (k.t === 'str') return { const: k.v };
    if (k.t === 'sym') {
      if (k.v === '(') { const e = cmp(); if (!eat(')')) fail('syntax'); return e; }
      return fail('syntax');
    }
    const next = peek();
    if (k.v === 'link' && next && next.t === 'sym' && next.v === '(' && !codes.includes('link')) {
      p += 1;
      const f = toks[p], comma = toks[p + 1], sc = toks[p + 2], close = toks[p + 3];
      if (!f || f.t !== 'id' || !comma || comma.t !== 'sym' || comma.v !== ',' || !sc || sc.t !== 'id' || !close || close.t !== 'sym' || close.v !== ')') return fail('syntax', 'link');
      p += 4;
      if (!ty[linkKey(f.v, sc.v)]) return fail('unknown_column', `${f.v}.${sc.v}`);
      return { link: { field: f.v, source: sc.v } };
    }
    if (next && next.t === 'sym' && next.v === '(' && ARITY[k.v] && !codes.includes(k.v)) { p += 1; return call(k.v); }
    if (!codes.includes(k.v)) return fail('unknown_column', k.v);
    return { field: k.v };
  };

  try {
    const e = cmp();
    if (p < toks.length) return { ok: false, error: 'syntax' };
    if (size(e) > 40 || depth(e) > 6) return { ok: false, error: 'too_big' };
    if (typeOf(e, ty) !== 'number') return { ok: false, error: 'type' };
    return { ok: true, expr: e };
  } catch {
    return bad ?? { ok: false, error: 'syntax' };
  }
}

export function formulaText(n: ExprNode): string {
  if ('field' in n) return n.field;
  if ('const' in n) return typeof n.const === 'string' ? `"${n.const}"` : String(n.const);
  if ('date' in n) return `date("${n.date}")`;
  if ('link' in n) return `link(${n.link.field}, ${n.link.source})`;
  const sym = { add: '+', sub: '-', mul: '*', div: '/', eq: '=', ne: '!=', gt: '>', ge: '>=', lt: '<', le: '<=' } as const;
  const a = n.args.map(formulaText);
  if (n.op in sym) return `(${a[0]}${sym[n.op as keyof typeof sym]}${a[1]})`;
  if (n.op === 'round') return `round(${a[0]}, ${n.digits ?? 0})`;
  if (n.op === 'date_part') return `${n.part ?? 'year'}(${a[0]})`;
  return `${n.op}(${a.join(', ')})`;
}
