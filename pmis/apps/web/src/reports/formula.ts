/**
 * Free calculated fields — the formula language (combined proposal v2, C1-3).
 *
 * A formula is text written by a report editor and parsed here into an AST that is stored in the
 * database (report_calculated_fields.formula_ast) and checked there again by
 * report_formula_validate before anything is saved. Nothing in a formula can reach outside the
 * report's own data: the only references are [column_code] (a column of the report) and
 * [calc:slug] (another calculated field of the same report). There is no SQL, no subquery, no
 * access to any other report or table. A metric:<code> reference is refused until the unified
 * metrics dictionary (g-1) lands.
 *
 * Grammar (precedence low to high): OR, AND, NOT, comparison (= != < <= > >=), additive (+ -),
 * multiplicative (* / %), unary minus, primary. Primary: number, 'string' ('' escapes a quote),
 * true / false, 'YYYY-MM-DD' date literal, [column_code] / [calc:slug] / [metric:code], IF(...),
 * COALESCE(...), NULLIF(a, b) and the functions ABS, ROUND(x[, n]), CEIL, FLOOR, MIN, MAX, SQRT,
 * POWER, UPPER, LOWER, TRIM, CONCAT, LENGTH, YEAR, MONTH, DAY, DATE_DIFF_DAYS(a, b), TODAY().
 *
 * Evaluation mirrors report_formula_eval in migration 10262 exactly: a value that does not fit
 * the operation yields NULL for that cell, never an error, so one bad value cannot break a whole
 * report. Dates are 'YYYY-MM-DD' text. Division by zero is NULL.
 */

export type FormulaAst =
  | { col: string }
  | { lit: string | number | boolean | null }
  | { op: string; args: FormulaAst[] }
  | { fn: string; args: FormulaAst[] }
  | { if: [FormulaAst, FormulaAst, FormulaAst] };

export type FormulaColumnType = 'number' | 'text' | 'date' | 'boolean';

export interface FormulaColumn {
  code: string;
  /** The column's type when the caller knows it; unknown types skip the static type check. */
  type?: FormulaColumnType;
}

export const FORMULA_FUNCTIONS = [
  'abs', 'round', 'ceil', 'floor', 'min', 'max', 'sqrt', 'power',
  'upper', 'lower', 'trim', 'concat', 'length',
  'year', 'month', 'day', 'date_diff_days', 'today', 'coalesce', 'nullif',
] as const;

export const FORMULA_MAX_NODES = 200;
export const FORMULA_MAX_FORMULA_LENGTH = 2000;

const COMPARISONS = ['=', '!=', '<', '<=', '>', '>='] as const;

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'ref'; value: string }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

function tokenize(text: string): { tokens: Token[]; errors: string[] } {
  const tokens: Token[] = [];
  const errors: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }
    if (ch === '(') { tokens.push({ kind: 'lparen' }); i += 1; continue; }
    if (ch === ')') { tokens.push({ kind: 'rparen' }); i += 1; continue; }
    if (ch === ',') { tokens.push({ kind: 'comma' }); i += 1; continue; }
    if (ch === '[') {
      const end = text.indexOf(']', i + 1);
      if (end === -1) { errors.push('A [column] reference needs a closing ].'); return { tokens, errors }; }
      const ref = text.slice(i + 1, end).trim();
      if (!/^[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)?$/.test(ref) && !/^calc:[a-z][a-z0-9_]{0,60}$/.test(ref) && !/^metric:[a-z][a-z0-9_]{0,60}$/.test(ref)) {
        errors.push(`Bad column reference: [${ref}].`);
        return { tokens, errors };
      }
      tokens.push({ kind: 'ref', value: ref });
      i = end + 1;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let value = '';
      let closed = false;
      while (j < text.length) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") { value += "'"; j += 2; continue; }
          closed = true;
          j += 1;
          break;
        }
        value += text[j];
        j += 1;
      }
      if (!closed) { errors.push('A text value needs a closing quote.'); return { tokens, errors }; }
      tokens.push({ kind: 'string', value });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(text.slice(i));
      if (!m) { errors.push(`Bad number near "${text.slice(i, i + 10)}".`); return { tokens, errors }; }
      tokens.push({ kind: 'number', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
      tokens.push({ kind: 'ident', value: m![0] });
      i += m![0].length;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (two === '!=' || two === '<=' || two === '>=') { tokens.push({ kind: 'op', value: two }); i += 2; continue; }
    if ('+-*/%=<>'.includes(ch)) { tokens.push({ kind: 'op', value: ch }); i += 1; continue; }
    errors.push(`Unexpected character: ${ch}.`);
    return { tokens, errors };
  }
  return { tokens, errors };
}

class Parser {
  private pos = 0;
  private readonly tokens: Token[];
  constructor(tokens: Token[]) { this.tokens = tokens; }

  parse(): { ast?: FormulaAst; errors: string[] } {
    if (this.tokens.length === 0) return { errors: ['A formula cannot be empty.'] };
    const ast = this.parseOr();
    if (!ast) return { errors: ['Could not read this formula.'] };
    if (this.pos < this.tokens.length) return { errors: ['Unexpected text at the end of the formula.'] };
    return { ast };
  }

  private peek(): Token | undefined { return this.tokens[this.pos]; }
  private next(): Token | undefined { return this.tokens[this.pos++]; }

  private parseOr(): FormulaAst | undefined {
    let left = this.parseAnd();
    while (this.peek()?.kind === 'ident' && (this.peek() as { value: string }).value.toUpperCase() === 'OR') {
      this.next();
      const right = this.parseAnd();
      if (!left || !right) return undefined;
      left = { op: 'or', args: [left, right] };
    }
    return left;
  }

  private parseAnd(): FormulaAst | undefined {
    let left = this.parseNot();
    while (this.peek()?.kind === 'ident' && (this.peek() as { value: string }).value.toUpperCase() === 'AND') {
      this.next();
      const right = this.parseNot();
      if (!left || !right) return undefined;
      left = { op: 'and', args: [left, right] };
    }
    return left;
  }

  private parseNot(): FormulaAst | undefined {
    if (this.peek()?.kind === 'ident' && (this.peek() as { value: string }).value.toUpperCase() === 'NOT') {
      this.next();
      const inner = this.parseNot();
      if (!inner) return undefined;
      return { op: 'not', args: [inner] };
    }
    return this.parseComparison();
  }

  private parseComparison(): FormulaAst | undefined {
    let left = this.parseAdditive();
    while (this.peek()?.kind === 'op' && (COMPARISONS as readonly string[]).includes((this.peek() as { value: string }).value)) {
      const op = (this.next() as { value: string }).value;
      const right = this.parseAdditive();
      if (!left || !right) return undefined;
      left = { op, args: [left, right] };
    }
    return left;
  }

  private parseAdditive(): FormulaAst | undefined {
    let left = this.parseMultiplicative();
    while (this.peek()?.kind === 'op' && ((this.peek() as { value: string }).value === '+' || (this.peek() as { value: string }).value === '-')) {
      const op = (this.next() as { value: string }).value;
      const right = this.parseMultiplicative();
      if (!left || !right) return undefined;
      left = { op, args: [left, right] };
    }
    return left;
  }

  private parseMultiplicative(): FormulaAst | undefined {
    let left = this.parseUnary();
    while (this.peek()?.kind === 'op' && ['*', '/', '%'].includes((this.peek() as { value: string }).value)) {
      const op = (this.next() as { value: string }).value;
      const right = this.parseUnary();
      if (!left || !right) return undefined;
      left = { op, args: [left, right] };
    }
    return left;
  }

  private parseUnary(): FormulaAst | undefined {
    if (this.peek()?.kind === 'op' && (this.peek() as { value: string }).value === '-') {
      this.next();
      const inner = this.parseUnary();
      if (!inner) return undefined;
      return { op: '*', args: [{ lit: -1 }, inner] };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaAst | undefined {
    const t = this.next();
    if (!t) return undefined;
    if (t.kind === 'number') return { lit: t.value };
    if (t.kind === 'string') return { lit: t.value };
    if (t.kind === 'ref') return { col: t.value };
    if (t.kind === 'lparen') {
      const inner = this.parseOr();
      if (this.next()?.kind !== 'rparen') return undefined;
      return inner;
    }
    if (t.kind === 'ident') {
      const name = t.value.toUpperCase();
      if (name === 'TRUE') return { lit: true };
      if (name === 'FALSE') return { lit: false };
      if (name === 'NULL') return { lit: null };
      const fn = t.value.toLowerCase();
      if (this.peek()?.kind !== 'lparen') return undefined;
      this.next();
      const args: FormulaAst[] = [];
      if (this.peek()?.kind !== 'rparen') {
        for (;;) {
          const arg = this.parseOr();
          if (!arg) return undefined;
          args.push(arg);
          const sep = this.next();
          if (sep?.kind === 'comma') continue;
          if (sep?.kind === 'rparen') break;
          return undefined;
        }
      } else {
        this.next();
      }
      if (fn === 'if') {
        if (args.length !== 3) return undefined;
        return { if: [args[0], args[1], args[2]] };
      }
      if (!(FORMULA_FUNCTIONS as readonly string[]).includes(fn)) return undefined;
      return { fn, args };
    }
    return undefined;
  }
}

/** Parses formula text into an AST. Returns errors instead of throwing. */
export function parseFormula(text: string): { ast?: FormulaAst; errors: string[] } {
  if (!text || !text.trim()) return { errors: ['A formula cannot be empty.'] };
  if (text.length > FORMULA_MAX_FORMULA_LENGTH) return { errors: [`A formula is at most ${FORMULA_MAX_FORMULA_LENGTH} characters.`] };
  const { tokens, errors } = tokenize(text);
  if (errors.length > 0) return { errors };
  return new Parser(tokens).parse();
}

/** The column codes a formula reads, in first-seen order. */
export function formulaRefs(ast: FormulaAst): string[] {
  const out: string[] = [];
  const walk = (node: FormulaAst): void => {
    if ('col' in node) { if (!out.includes(node.col)) out.push(node.col); return; }
    if ('lit' in node) return;
    if ('if' in node) { node.if.forEach(walk); return; }
    node.args.forEach(walk);
  };
  walk(ast);
  return out;
}

export function formulaDepth(ast: FormulaAst): number {
  if ('col' in ast || 'lit' in ast) return 1;
  if ('if' in ast) return 1 + Math.max(...ast.if.map(formulaDepth));
  return 1 + (ast.args.length === 0 ? 0 : Math.max(...ast.args.map(formulaDepth)));
}

export function formulaNodeCount(ast: FormulaAst): number {
  if ('col' in ast || 'lit' in ast) return 1;
  if ('if' in ast) return 1 + ast.if.reduce((n, a) => n + formulaNodeCount(a), 0);
  return 1 + ast.args.reduce((n, a) => n + formulaNodeCount(a), 0);
}

const ARG_COUNTS: Record<string, [number, number]> = {
  abs: [1, 1], round: [1, 2], ceil: [1, 1], floor: [1, 1], min: [1, 99], max: [1, 99],
  sqrt: [1, 1], power: [2, 2], upper: [1, 1], lower: [1, 1], trim: [1, 1],
  concat: [1, 99], length: [1, 1], year: [1, 1], month: [1, 1], day: [1, 1],
  date_diff_days: [2, 2], today: [0, 0], coalesce: [1, 99], nullif: [2, 2],
};

/**
 * Checks a parsed formula against a report: known columns and calculated fields, no cycles,
 * depth and node caps, no metric: references. Column types are checked only when the caller
 * knows them; a column without a known type is checked at run time instead (NULL on mismatch).
 * `selfSlug` is the field being edited, so a reference to itself is a cycle, not a known field.
 */
export function validateFormulaAst(
  ast: FormulaAst,
  columns: FormulaColumn[],
  fieldSlugs: string[],
  selfSlug?: string,
  maxDepth = 10,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const depth = formulaDepth(ast);
  if (depth > maxDepth) errors.push(`A formula is at most ${maxDepth} levels deep.`);
  if (formulaNodeCount(ast) > FORMULA_MAX_NODES) errors.push(`A formula has at most ${FORMULA_MAX_NODES} parts.`);
  const byCode = new Map(columns.map((c) => [c.code, c.type]));
  const refs = formulaRefs(ast);
  for (const ref of refs) {
    if (ref.startsWith('metric:')) {
      errors.push('Metric references need the metrics dictionary, which is not built yet.');
    } else if (ref.startsWith('calc:')) {
      const slug = ref.slice(5);
      if (slug === selfSlug) errors.push('A field cannot refer to itself.');
      else if (!fieldSlugs.includes(slug)) errors.push(`Unknown calculated field: ${ref}.`);
    } else if (!byCode.has(ref)) {
      errors.push(`Unknown column: ${ref}.`);
    }
  }
  // Static type check, only where the column type is known: a function or operator that cannot
  // work on the operand's type is refused before saving instead of failing at run time.
  const typeOf = (node: FormulaAst): FormulaColumnType | 'unknown' => {
    if ('lit' in node) {
      if (typeof node.lit === 'number') return 'number';
      if (typeof node.lit === 'boolean') return 'boolean';
      if (typeof node.lit === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(node.lit) ? 'date' : 'text';
      return 'unknown';
    }
    if ('col' in node) {
      if (node.col.startsWith('calc:')) return 'unknown';
      return byCode.get(node.col) ?? 'unknown';
    }
    if ('if' in node) return typeOf(node.if[1]);
    const first = node.args.length > 0 ? typeOf(node.args[0]) : 'unknown';
    if (node.fn === 'upper' || node.fn === 'lower' || node.fn === 'trim' || node.fn === 'concat') return 'text';
    if (['abs', 'round', 'ceil', 'floor', 'min', 'max', 'sqrt', 'power', 'length', 'year', 'month', 'day', 'date_diff_days'].includes(node.fn)) return 'number';
    if (node.fn === 'today') return 'date';
    return first;
  };
  const checkTypes = (node: FormulaAst): void => {
    if ('col' in node || 'lit' in node) return;
    if ('if' in node) { node.if.forEach(checkTypes); return; }
    const fn = node.fn;
    const [min, max] = ARG_COUNTS[fn] ?? [0, 99];
    if (node.args.length < min || node.args.length > max) {
      errors.push(`Function ${fn.toUpperCase()} takes ${min === max ? min : `${min} to ${max}`} value(s).`);
    }
    const argTypes = node.args.map(typeOf);
    const needNumber = ['abs', 'round', 'ceil', 'floor', 'sqrt', 'power', 'min', 'max'];
    const needText = ['upper', 'lower', 'trim', 'length'];
    const needDate = ['year', 'month', 'day', 'date_diff_days'];
    if (needNumber.includes(fn) && argTypes.some((t) => t === 'text' || t === 'date' || t === 'boolean')) {
      errors.push(`Function ${fn.toUpperCase()} needs numbers.`);
    }
    if (needText.includes(fn) && argTypes.some((t) => t === 'number' || t === 'date' || t === 'boolean')) {
      errors.push(`Function ${fn.toUpperCase()} needs text.`);
    }
    if (needDate.includes(fn) && argTypes.some((t) => t === 'number' || t === 'text' || t === 'boolean')) {
      errors.push(`Function ${fn.toUpperCase()} needs dates.`);
    }
    node.args.forEach(checkTypes);
  };
  checkTypes(ast);
  return { valid: errors.length === 0, errors };
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?[0-9]+(\.[0-9]+)?$/.test(value.trim())) return Number(value);
  return null;
}

function toText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return ['true', 'yes', '1'].includes(value.toLowerCase());
  return false;
}

function toDate(value: unknown): Date | null {
  const s = toText(value);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function compareValues(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na < nb ? -1 : na > nb ? 1 : 0;
  const da = toDate(a);
  const db = toDate(b);
  if (da && db) return da.getTime() < db.getTime() ? -1 : da.getTime() > db.getTime() ? 1 : 0;
  const sa = toText(a);
  const sb = toText(b);
  if (sa === null || sb === null) return null;
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/**
 * Evaluates a formula over one row (column code -> value, plus 'calc:<slug>' entries for fields
 * already evaluated). Mirrors report_formula_eval: any type error yields NULL, never a throw.
 */
export function evaluateFormula(ast: FormulaAst, row: Record<string, unknown>): unknown {
  if ('lit' in ast) return ast.lit;
  if ('col' in ast) {
    const v = row[ast.col];
    return v === undefined ? null : v;
  }
  if ('if' in ast) {
    return toBool(evaluateFormula(ast.if[0], row)) ? evaluateFormula(ast.if[1], row) : evaluateFormula(ast.if[2], row);
  }
  if ('fn' in ast) {
    const fn = ast.fn;
    const vals = ast.args.map((a) => evaluateFormula(a, row));
    if (fn === 'today') {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (fn === 'coalesce') {
      for (const v of vals) if (v !== null && v !== undefined) return v;
      return null;
    }
    if (fn === 'nullif') return vals[0] !== vals[1] ? vals[0] : null;
    if (vals.length === 0) return null;
    const n = toNumber(vals[0]);
    switch (fn) {
      case 'abs': return n === null ? null : Math.abs(n);
      case 'ceil': return n === null ? null : Math.ceil(n);
      case 'floor': return n === null ? null : Math.floor(n);
      case 'sqrt': return n === null || n < 0 ? null : Math.sqrt(n);
      case 'round': {
        if (n === null) return null;
        const places = vals.length > 1 ? toNumber(vals[1]) ?? 0 : 0;
        const f = 10 ** places;
        return Math.round(n * f) / f;
      }
      case 'power': {
        const m = vals.length > 1 ? toNumber(vals[1]) : null;
        return n === null || m === null ? null : n ** m;
      }
      case 'min': {
        const nums = vals.map(toNumber);
        return nums.some((x) => x === null) ? null : Math.min(...(nums as number[]));
      }
      case 'max': {
        const nums = vals.map(toNumber);
        return nums.some((x) => x === null) ? null : Math.max(...(nums as number[]));
      }
      case 'upper': { const s = toText(vals[0]); return s === null ? null : s.toUpperCase(); }
      case 'lower': { const s = toText(vals[0]); return s === null ? null : s.toLowerCase(); }
      case 'trim': { const s = toText(vals[0]); return s === null ? null : s.trim(); }
      case 'concat': return vals.map((v) => (v === null || v === undefined ? '' : toText(v) ?? '')).join('');
      case 'length': { const s = toText(vals[0]); return s === null ? null : s.length; }
      case 'year': { const d = toDate(vals[0]); return d === null ? null : d.getUTCFullYear(); }
      case 'month': { const d = toDate(vals[0]); return d === null ? null : d.getUTCMonth() + 1; }
      case 'day': { const d = toDate(vals[0]); return d === null ? null : d.getUTCDate(); }
      case 'date_diff_days': {
        const a = toDate(vals[0]);
        const b = vals.length > 1 ? toDate(vals[1]) : null;
        return a === null || b === null ? null : Math.round((b.getTime() - a.getTime()) / 86400000);
      }
      default: return null;
    }
  }
  // Operator node.
  const vals = ast.args.map((a) => evaluateFormula(a, row));
  if (ast.op === 'not') return !toBool(vals[0]);
  if (ast.op === 'and') return vals.every(toBool);
  if (ast.op === 'or') return vals.some(toBool);
  if (vals.length !== 2) return null;
  if (['+', '-', '*', '/', '%'].includes(ast.op)) {
    const a = toNumber(vals[0]);
    const b = toNumber(vals[1]);
    if (a === null || b === null) return null;
    if (ast.op === '+') return a + b;
    if (ast.op === '-') return a - b;
    if (ast.op === '*') return a * b;
    if (ast.op === '/') return b === 0 ? null : a / b;
    return b === 0 ? null : a % b;
  }
  const a = vals[0];
  const b = vals[1];
  if (ast.op === '=') return a === b || (a === null && b === null);
  if (ast.op === '!=') return !(a === b || (a === null && b === null));
  const cmp = compareValues(a, b);
  if (cmp === null) return null;
  if (ast.op === '<') return cmp < 0;
  if (ast.op === '<=') return cmp <= 0;
  if (ast.op === '>') return cmp > 0;
  if (ast.op === '>=') return cmp >= 0;
  return null;
}

export interface CalculatedFieldInput {
  slug: string;
  formula_ast: FormulaAst;
}

/**
 * Orders calculated fields so every field is evaluated after the fields it reads.
 * Throws on a cycle (the database refuses the save too, so this is a second guard).
 */
export function orderFieldsForEvaluation(fields: CalculatedFieldInput[]): CalculatedFieldInput[] {
  const bySlug = new Map(fields.map((f) => [f.slug, f]));
  const ordered: CalculatedFieldInput[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (f: CalculatedFieldInput): void => {
    if (done.has(f.slug)) return;
    if (visiting.has(f.slug)) throw new Error('Calculated fields cannot refer to each other in a circle.');
    visiting.add(f.slug);
    for (const ref of formulaRefs(f.formula_ast)) {
      if (ref.startsWith('calc:')) {
        const dep = bySlug.get(ref.slice(5));
        if (dep) visit(dep);
      }
    }
    visiting.delete(f.slug);
    done.add(f.slug);
    ordered.push(f);
  };
  fields.forEach(visit);
  return ordered;
}

/**
 * Evaluates a report's calculated fields over one row and returns the row with the
 * 'calc:<slug>' entries filled in, in dependency order.
 */
export function evaluateCalculatedFields(
  fields: CalculatedFieldInput[],
  row: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const f of orderFieldsForEvaluation(fields)) {
    out[`calc:${f.slug}`] = evaluateFormula(f.formula_ast, out);
  }
  return out;
}

/** The result of a formula for display: the value, or null when the formula yields nothing. */
export function formatCalculatedValue(value: unknown, outputType: FormulaColumnType, format?: string | null): string {
  if (value === null || value === undefined) return '';
  if (outputType === 'number' && typeof value === 'number') {
    return format ? value.toFixed(Number(format) || 0) : String(value);
  }
  return String(value);
}
