import {
  parseFormula,
  validateFormulaAst,
  evaluateFormula,
  orderFieldsForEvaluation,
  evaluateCalculatedFields,
  formulaRefs,
  formulaDepth,
  type FormulaAst,
} from '../src/reports/formula';

describe('formula parser', () => {
  it('parses a plain column reference', () => {
    expect(parseFormula('[amount]').ast).toEqual({ col: 'amount' });
  });

  it('parses arithmetic with precedence', () => {
    const { ast } = parseFormula('[price] * [qty] - [discount]');
    expect(ast).toEqual({
      op: '-',
      args: [{ op: '*', args: [{ col: 'price' }, { col: 'qty' }] }, { col: 'discount' }],
    });
  });

  it('parses IF, COALESCE and comparisons', () => {
    const { ast } = parseFormula("IF([qty] > 0, [amount] / [qty], COALESCE([fallback], 0))");
    expect(ast).toEqual({
      if: [
        { op: '>', args: [{ col: 'qty' }, { lit: 0 }] },
        { op: '/', args: [{ col: 'amount' }, { col: 'qty' }] },
        { fn: 'coalesce', args: [{ col: 'fallback' }, { lit: 0 }] },
      ],
    });
  });

  it('parses text, dates and boolean operators', () => {
    const { ast } = parseFormula("UPPER([name]) = 'DONE' AND NOT [archived]");
    expect(ast).toEqual({
      op: 'and',
      args: [
        { op: '=', args: [{ fn: 'upper', args: [{ col: 'name' }] }, { lit: 'DONE' }] },
        { op: 'not', args: [{ col: 'archived' }] },
      ],
    });
  });

  it('parses a date literal and TODAY()', () => {
    const { ast } = parseFormula("DATE_DIFF_DAYS([due], TODAY())");
    expect(ast).toEqual({
      fn: 'date_diff_days',
      args: [{ col: 'due' }, { fn: 'today', args: [] }],
    });
  });

  it('refuses an empty formula', () => {
    expect(parseFormula('').errors).toEqual(['A formula cannot be empty.']);
  });

  it('refuses an unclosed string', () => {
    expect(parseFormula("'abc").errors.length).toBeGreaterThan(0);
  });

  it('refuses an unknown function', () => {
    expect(parseFormula('EVIL([amount])').errors.length).toBeGreaterThan(0);
  });

  it('refuses trailing text', () => {
    expect(parseFormula('[amount] xyz').errors.length).toBeGreaterThan(0);
  });

  it('keeps an escaped quote inside a string', () => {
    expect(parseFormula("'it''s'").ast).toEqual({ lit: "it's" });
  });
});

describe('formula validation', () => {
  const columns = [
    { code: 'amount', type: 'number' as const },
    { code: 'qty', type: 'number' as const },
    { code: 'name', type: 'text' as const },
    { code: 'due', type: 'date' as const },
  ];

  it('accepts a formula over known columns', () => {
    const { ast } = parseFormula('[amount] * [qty]');
    expect(validateFormulaAst(ast!, columns, []).valid).toBe(true);
  });

  it('refuses an unknown column', () => {
    const { ast } = parseFormula('[nope] + 1');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown column: nope.');
  });

  it('refuses a metric: reference until the dictionary lands', () => {
    const { ast } = parseFormula('[metric:progress] * 100');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('metrics dictionary');
  });

  it('refuses a reference to itself', () => {
    const { ast } = parseFormula('[calc:total] + 1');
    const checked = validateFormulaAst(ast!, columns, ['total'], 'total');
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('cannot refer to itself');
  });

  it('refuses a reference to an unknown calculated field', () => {
    const { ast } = parseFormula('[calc:ghost] + 1');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown calculated field: calc:ghost.');
  });

  it('refuses UPPER on a number column', () => {
    const { ast } = parseFormula('UPPER([amount])');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('needs text');
  });

  it('refuses ABS on a text column', () => {
    const { ast } = parseFormula('ABS([name])');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('needs numbers');
  });

  it('refuses a wrong argument count', () => {
    const { ast } = parseFormula('POWER([amount])');
    const checked = validateFormulaAst(ast!, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('takes 2 value(s)');
  });

  it('refuses a formula deeper than the cap', () => {
    let text = '[amount]';
    for (let i = 0; i < 12; i += 1) text = `ABS(${text})`;
    const { ast } = parseFormula(text);
    const checked = validateFormulaAst(ast!, columns, [], undefined, 10);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('at most 10 levels deep');
  });
});

describe('formula evaluation', () => {
  const row = { amount: 10, qty: 3, name: 'abc', due: '2026-12-01', archived: false };

  it('evaluates arithmetic', () => {
    expect(evaluateFormula(parseFormula('[amount] * [qty] + 1').ast!, row)).toBe(31);
  });

  it('evaluates IF and comparisons', () => {
    expect(evaluateFormula(parseFormula('IF([qty] > 2, 1, 0)').ast!, row)).toBe(1);
    expect(evaluateFormula(parseFormula('IF([qty] > 9, 1, 0)').ast!, row)).toBe(0);
  });

  it('yields NULL on division by zero, never an error', () => {
    expect(evaluateFormula(parseFormula('[amount] / ([qty] - 3)').ast!, row)).toBeNull();
  });

  it('yields NULL on a type error, never an error', () => {
    expect(evaluateFormula(parseFormula('[name] + 1').ast!, row)).toBeNull();
    expect(evaluateFormula(parseFormula('ABS([name])').ast!, row)).toBeNull();
  });

  it('evaluates text functions', () => {
    expect(evaluateFormula(parseFormula("UPPER([name])").ast!, row)).toBe('ABC');
    expect(evaluateFormula(parseFormula("CONCAT([name], '-', [qty])").ast!, row)).toBe('abc-3');
    expect(evaluateFormula(parseFormula('LENGTH([name])').ast!, row)).toBe(3);
  });

  it('evaluates date functions', () => {
    expect(evaluateFormula(parseFormula('YEAR([due])').ast!, row)).toBe(2026);
    expect(evaluateFormula(parseFormula('MONTH([due])').ast!, row)).toBe(12);
    expect(evaluateFormula(parseFormula("DATE_DIFF_DAYS([due], '2026-12-11')").ast!, row)).toBe(10);
  });

  it('evaluates COALESCE and NULLIF', () => {
    expect(evaluateFormula(parseFormula('COALESCE([missing], 7)').ast!, row)).toBe(7);
    expect(evaluateFormula(parseFormula('NULLIF([qty], 3)').ast!, row)).toBeNull();
    expect(evaluateFormula(parseFormula('NULLIF([qty], 4)').ast!, row)).toBe(3);
  });

  it('evaluates AND, OR and NOT', () => {
    expect(evaluateFormula(parseFormula('[qty] > 1 AND NOT [archived]').ast!, row)).toBe(true);
    expect(evaluateFormula(parseFormula('[qty] > 9 OR [archived]').ast!, row)).toBe(false);
  });

  it('reads a missing column as NULL', () => {
    expect(evaluateFormula(parseFormula('[missing] + 1').ast!, row)).toBeNull();
  });
});

describe('formula helpers', () => {
  it('collects references', () => {
    const ast: FormulaAst = { op: '+', args: [{ col: 'amount' }, { col: 'calc:total' }] };
    expect(formulaRefs(ast)).toEqual(['amount', 'calc:total']);
  });

  it('measures depth', () => {
    expect(formulaDepth({ col: 'amount' })).toBe(1);
    expect(formulaDepth({ op: '+', args: [{ col: 'a' }, { col: 'b' }] })).toBe(2);
  });

  it('orders fields by dependency and evaluates them in order', () => {
    const fields = [
      { slug: 'total', formula_ast: parseFormula('[amount] * [qty]').ast! },
      { slug: 'with_tax', formula_ast: parseFormula('[calc:total] * 1.15').ast! },
    ];
    const ordered = orderFieldsForEvaluation(fields);
    expect(ordered.map((f) => f.slug)).toEqual(['total', 'with_tax']);
    const out = evaluateCalculatedFields(fields, { amount: 10, qty: 2 });
    expect(out['calc:total']).toBe(20);
    expect(out['calc:with_tax']).toBe(23);
  });

  it('refuses a dependency cycle', () => {
    const fields = [
      { slug: 'a', formula_ast: parseFormula('[calc:b] + 1').ast! },
      { slug: 'b', formula_ast: parseFormula('[calc:a] + 1').ast! },
    ];
    expect(() => orderFieldsForEvaluation(fields)).toThrow('in a circle');
  });
});
