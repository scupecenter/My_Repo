// A text formula over the number columns of a register, such as `(price*qty)-discount` or `round(total/count, 2)`, turned into the expression tree the API stores.
// Operators: + - * / and parentheses. Functions: min(a,b,...), max(a,b,...), round(x) or round(x, digits). Names are column codes. Limits match the database: 40 parts, 6 levels.
export type ExprNode = { field: string } | { const: number } | { op: 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'round'; args: ExprNode[]; digits?: number };
export type ParseResult = { ok: true; expr: ExprNode } | { ok: false; error: 'empty' | 'syntax' | 'unknown_column' | 'too_big'; detail?: string };

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'sym'; v: string };

function lex(src: string): Tok[] | null {
  const out: Tok[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),]))/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return null;
    out.push(m[1] !== undefined ? { t: 'num', v: Number(m[1]) } : m[2] !== undefined ? { t: 'id', v: m[2] } : { t: 'sym', v: m[3] });
    i = re.lastIndex;
  }
  return out;
}

export function size(n: ExprNode): number { return 1 + ('args' in n ? n.args.reduce((s, a) => s + size(a), 0) : 0); }
export function depth(n: ExprNode): number { return 1 + ('args' in n ? Math.max(0, ...n.args.map(depth)) : 0); }

export function parseFormula(src: string, codes: string[]): ParseResult {
  if (!src.trim()) return { ok: false, error: 'empty' };
  const toks = lex(src);
  if (!toks || !toks.length) return { ok: false, error: 'syntax' };
  let p = 0;
  let bad: ParseResult | null = null;
  const fail = (error: 'syntax' | 'unknown_column', detail?: string): never => { bad = { ok: false, error, detail }; throw new Error(error); };
  const peek = () => toks[p];
  const eat = (v: string) => { const k = toks[p]; if (k && k.t === 'sym' && k.v === v) { p += 1; return true; } return false; };
  const bin = (op: 'add' | 'sub' | 'mul' | 'div', a: ExprNode, b: ExprNode): ExprNode => ({ op, args: [a, b] });

  const expr = (): ExprNode => {
    let l = term();
    for (;;) { if (eat('+')) l = bin('add', l, term()); else if (eat('-')) l = bin('sub', l, term()); else return l; }
  };
  const term = (): ExprNode => {
    let l = unary();
    for (;;) { if (eat('*')) l = bin('mul', l, unary()); else if (eat('/')) l = bin('div', l, unary()); else return l; }
  };
  const unary = (): ExprNode => (eat('-') ? bin('sub', { const: 0 }, unary()) : atom());
  const atom = (): ExprNode => {
    const k = peek();
    if (!k) return fail('syntax');
    p += 1;
    if (k.t === 'num') return { const: k.v };
    if (k.t === 'sym') {
      if (k.v === '(') { const e = expr(); if (!eat(')')) fail('syntax'); return e; }
      return fail('syntax');
    }
    const next = peek();
    if (next && next.t === 'sym' && next.v === '(' && ['min', 'max', 'round'].includes(k.v) && !codes.includes(k.v)) {
      p += 1;
      const args: ExprNode[] = [expr()];
      while (eat(',')) args.push(expr());
      if (!eat(')')) fail('syntax');
      if (k.v === 'round') {
        if (args.length === 1) return { op: 'round', args, digits: 0 };
        const d = args[1];
        if (args.length !== 2 || !('const' in d) || !Number.isInteger(d.const) || d.const < 0 || d.const > 6) return fail('syntax', 'round');
        return { op: 'round', args: [args[0]], digits: d.const };
      }
      if (args.length < 2 || args.length > 8) return fail('syntax', k.v);
      return { op: k.v as 'min' | 'max', args };
    }
    if (!codes.includes(k.v)) return fail('unknown_column', k.v);
    return { field: k.v };
  };

  try {
    const e = expr();
    if (p < toks.length) return { ok: false, error: 'syntax' };
    if (size(e) > 40 || depth(e) > 6) return { ok: false, error: 'too_big' };
    return { ok: true, expr: e };
  } catch {
    return bad ?? { ok: false, error: 'syntax' };
  }
}

export function formulaText(n: ExprNode): string {
  if ('field' in n) return n.field;
  if ('const' in n) return String(n.const);
  const sym = { add: '+', sub: '-', mul: '*', div: '/' } as const;
  if (n.op in sym) return `(${formulaText(n.args[0])}${sym[n.op as keyof typeof sym]}${formulaText(n.args[1])})`;
  const a = n.args.map(formulaText);
  if (n.op === 'round') return `round(${a[0]}, ${n.digits ?? 0})`;
  return `${n.op}(${a.join(', ')})`;
}

/** C3-7 (10422): the text of a stored formula, either form, for a column header or a list cell. */
export function formulaDisplay(formula: unknown): string | undefined {
  if (!formula || typeof formula !== 'object') return undefined;
  const f = formula as { expr?: ExprNode; op?: string; a?: string; b?: string };
  if (f.expr) {
    try { return formulaText(f.expr); } catch { return undefined; }
  }
  if (typeof f.op === 'string' && typeof f.a === 'string' && typeof f.b === 'string') return `${f.op}(${f.a}, ${f.b})`;
  return undefined;
}

/** C3-7 (10422): the column codes a stored formula reads, in order (the sample inputs of a test). */
export function formulaColumns(formula: unknown): string[] {
  if (!formula || typeof formula !== 'object') return [];
  const f = formula as { expr?: ExprNode; a?: string; b?: string };
  if (f.expr) {
    const out: string[] = [];
    const walk = (n: ExprNode): void => {
      if ('field' in n) { if (!out.includes(n.field)) out.push(n.field); return; }
      if ('args' in n) n.args.forEach(walk);
    };
    walk(f.expr);
    return out;
  }
  return [f.a, f.b].filter((x): x is string => typeof x === 'string' && x !== '');
}

/**
 * Package I — ONE formula engine, two surfaces. Register computed columns
 * (this file, C3-7) and report calculated fields (#3993, package E) are the
 * same language at different widths: the register surface is the numeric
 * subset (+ - * /, parentheses, min/max/round, plain column codes, 40 nodes,
 * depth 6); the report surface adds text/date/condition functions and writes
 * references as [column_code] with UPPER-CASE function names. The semantics
 * of the shared subset are identical and pinned here so the two can never
 * drift: a missing or non-numeric operand yields null (never an error),
 * division by zero yields null, min/max propagate null, round is
 * Math.round(x * 10^digits) / 10^digits with digits 0..6. Handoff to
 * package E: consume `toReportFormulaText` / `parseReportFormulaSubset`
 * (or mirror them) instead of a second numeric grammar; widening the subset
 * happens here first, then in the report parser and both SQL validators.
 */
export const FORMULA_ENGINE = {
  operators: ['add', 'sub', 'mul', 'div'] as const,
  functions: ['min', 'max', 'round'] as const,
  maxNodes: 40,
  maxDepth: 6,
  nullPropagates: true,
  divisionByZero: 'null',
} as const;

/** Evaluate a register formula over one record's values. Null in, null out; never throws. */
export function evaluateFormula(node: ExprNode, values: Record<string, unknown>): number | null {
  if ('field' in node) {
    const v = values[node.field];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  if ('const' in node) return Number.isFinite(node.const) ? node.const : null;
  const args = node.args.map((a) => evaluateFormula(a, values));
  if (args.some((a) => a === null)) return null;
  const nums = args as number[];
  switch (node.op) {
    case 'add': return nums[0]! + nums[1]!;
    case 'sub': return nums[0]! - nums[1]!;
    case 'mul': return nums[0]! * nums[1]!;
    case 'div': return nums[1] === 0 ? null : nums[0]! / nums[1]!;
    case 'min': return Math.min(...nums);
    case 'max': return Math.max(...nums);
    case 'round': {
      const f = 10 ** (node.digits ?? 0);
      return Math.round(nums[0]! * f) / f;
    }
  }
}

/** The same formula in report-surface text: [column_code] references, UPPER-CASE functions. */
export function toReportFormulaText(node: ExprNode): string {
  if ('field' in node) return `[${node.field}]`;
  if ('const' in node) return String(node.const);
  const sym = { add: '+', sub: '-', mul: '*', div: '/' } as const;
  if (node.op in sym) return `(${toReportFormulaText(node.args[0]!)}${sym[node.op as keyof typeof sym]}${toReportFormulaText(node.args[1]!)})`;
  const a = node.args.map(toReportFormulaText);
  if (node.op === 'round') return `ROUND(${a[0]}, ${node.digits ?? 0})`;
  return `${node.op.toUpperCase()}(${a.join(', ')})`;
}

/**
 * Parse report-surface text that stays inside the shared numeric subset.
 * Anything wider (text/date/condition functions, [calc:..], comparisons)
 * is refused as syntax here — it belongs to the report surface only and a
 * register column must never silently accept it.
 */
export function parseReportFormulaSubset(src: string, codes: string[]): ParseResult {
  if (/\[calc:|\[metric:|IF\s*\(|COALESCE|NULLIF|'|<=|>=|!=|=|<|>|%/.test(src)) return { ok: false, error: 'syntax' };
  const text = src
    .replace(/\[([A-Za-z_][A-Za-z0-9_]*)\]/g, '$1')
    .replace(/\b(MIN|MAX|ROUND)\s*\(/g, (_m, fn: string) => `${fn.toLowerCase()}(`);
  if (text.includes('[') || text.includes(']')) return { ok: false, error: 'syntax' };
  return parseFormula(text, codes);
}
