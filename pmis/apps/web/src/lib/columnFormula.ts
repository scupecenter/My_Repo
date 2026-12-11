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
