import {
  validateDrillQuery,
  validateCrossFilters,
  drillQueryLimit,
  drillFieldKind,
  encodeCrossFilters,
  decodeCrossFilters,
  addCrossFilter,
  removeCrossFilter,
  drillBreadcrumb,
  DRILL_ROW_LIMIT_DEFAULT,
  DRILL_ROW_LIMIT_MAX,
} from '../src/reports/drill-query';

describe('drill query validation', () => {
  const columns = ['site_code', 'region', 'record_type', 'state', 'amount', 'qty', 'name', 'due'];

  it('accepts a query over known columns', () => {
    const checked = validateDrillQuery(
      { columns: ['amount', 'qty'], filters: [{ field: 'amount', op: '>', value: 10 }], sort: { field: 'amount', dir: 'desc' }, limit: 50 },
      columns,
    );
    expect(checked.valid).toBe(true);
  });

  it('accepts a calc: display column when the field exists', () => {
    const checked = validateDrillQuery({ columns: ['calc:total', 'amount'] }, columns, ['total']);
    expect(checked.valid).toBe(true);
  });

  it('refuses a query with no columns', () => {
    expect(validateDrillQuery({ columns: [] }, columns).errors).toContain('A query needs at least one column.');
  });

  it('refuses an unknown column', () => {
    const checked = validateDrillQuery({ columns: ['nope'] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown column: nope.');
  });

  it('refuses an unknown calculated field', () => {
    const checked = validateDrillQuery({ columns: ['calc:ghost'] }, columns, []);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown calculated field: calc:ghost.');
  });

  it('refuses a duplicated column', () => {
    const checked = validateDrillQuery({ columns: ['amount', 'amount'] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors).toContain('A column is listed twice.');
  });

  it('refuses a filter on an unknown column', () => {
    const checked = validateDrillQuery({ columns: ['amount'], filters: [{ field: 'nope', op: '=', value: 1 }] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown column: nope.');
  });

  it('refuses a filter on a calculated field', () => {
    const checked = validateDrillQuery(
      { columns: ['calc:total'], filters: [{ field: 'calc:total', op: '>', value: 1 }] },
      columns, ['total'],
    );
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('cannot be filtered');
  });

  it('refuses an unknown filter operator', () => {
    const checked = validateDrillQuery({ columns: ['amount'], filters: [{ field: 'amount', op: 'LIKE', value: 1 }] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Unknown filter operator: LIKE.');
  });

  it('refuses a filter without a value', () => {
    const checked = validateDrillQuery({ columns: ['amount'], filters: [{ field: 'amount', op: '=' }] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('needs a value');
  });

  it('refuses `in` without a list', () => {
    const checked = validateDrillQuery({ columns: ['state'], filters: [{ field: 'state', op: 'in', value: 'approved' }] }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('needs a list of values');
  });

  it('accepts is_empty without a value', () => {
    const checked = validateDrillQuery({ columns: ['name'], filters: [{ field: 'name', op: 'is_empty' }] }, columns);
    expect(checked.valid).toBe(true);
  });

  it('refuses a sort on a column that is not selected', () => {
    const checked = validateDrillQuery({ columns: ['amount'], sort: { field: 'qty', dir: 'asc' } }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('Sort needs a selected column.');
  });

  it('refuses a sort on a calculated field', () => {
    const checked = validateDrillQuery({ columns: ['calc:total'], sort: { field: 'calc:total', dir: 'asc' } }, columns, ['total']);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('cannot be sorted');
  });

  it('refuses a limit above the max', () => {
    const checked = validateDrillQuery({ columns: ['amount'], limit: 501 }, columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors[0]).toContain('The row limit is 1 to 500.');
  });

  it('refuses a non-object query', () => {
    expect(validateDrillQuery('amount', columns).valid).toBe(false);
    expect(validateDrillQuery(null, columns).valid).toBe(false);
  });
});

describe('cross-filter validation', () => {
  const columns = ['amount', 'state'];

  it('accepts valid triples', () => {
    expect(validateCrossFilters([{ field: 'state', op: '=', value: 'approved' }], columns).valid).toBe(true);
  });

  it('refuses an unknown column and an unknown operator', () => {
    const checked = validateCrossFilters([{ field: 'nope', op: 'LIKE', value: 1 }], columns);
    expect(checked.valid).toBe(false);
    expect(checked.errors.length).toBe(2);
  });
});

describe('drill query limits', () => {
  it('defaults to 100 and caps at 500', () => {
    expect(drillQueryLimit({ columns: ['amount'] })).toBe(DRILL_ROW_LIMIT_DEFAULT);
    expect(drillQueryLimit({ columns: ['amount'], limit: 50 })).toBe(50);
    expect(drillQueryLimit({ columns: ['amount'], limit: 900 })).toBe(DRILL_ROW_LIMIT_MAX);
  });
});

describe('drill field kinds', () => {
  it('classifies codes', () => {
    expect(drillFieldKind('site_code')).toBe('fixed');
    expect(drillFieldKind('state')).toBe('fixed');
    expect(drillFieldKind('amount')).toBe('field');
    expect(drillFieldKind('cf:owner')).toBe('custom');
    expect(drillFieldKind('calc:total')).toBe('calculated');
  });
});

describe('cross-filter URL sync', () => {
  it('round-trips through the URL', () => {
    const filters = [{ field: 'state', op: '=' as const, value: 'approved' }, { field: 'amount', op: '>' as const, value: 10 }];
    expect(decodeCrossFilters(encodeCrossFilters(filters))).toEqual(filters);
  });

  it('returns null for a bad value', () => {
    expect(decodeCrossFilters('not%20filters')).toBeNull();
    expect(decodeCrossFilters(null)).toBeNull();
    expect(decodeCrossFilters('')).toBeNull();
  });

  it('adds a filter without stacking the same field and operator', () => {
    const filters = [{ field: 'state', op: '=' as const, value: 'approved' }];
    const added = addCrossFilter(filters, { field: 'state', op: '=', value: 'draft' });
    expect(added).toEqual([{ field: 'state', op: '=', value: 'draft' }]);
    const kept = addCrossFilter(filters, { field: 'amount', op: '>', value: 5 });
    expect(kept).toHaveLength(2);
  });

  it('removes one filter', () => {
    const filters = [
      { field: 'state', op: '=' as const, value: 'approved' },
      { field: 'amount', op: '>' as const, value: 5 },
    ];
    expect(removeCrossFilter(filters, 'state', '=')).toEqual([{ field: 'amount', op: '>', value: 5 }]);
  });
});

describe('drill breadcrumb', () => {
  it('builds report -> record -> linked record and caps at depth 2', () => {
    const crumbs = drillBreadcrumb('Monthly report', 'r1', [
      { label: 'Site A', kind: 'site', id: 's1' },
      { label: 'Task 1', kind: 'task', id: 't1' },
      { label: 'Extra', kind: 'site', id: 's2' },
    ]);
    expect(crumbs).toHaveLength(3);
    expect(crumbs[0]).toEqual({ level: 0, label: 'Monthly report', kind: 'report', id: 'r1', reportId: 'r1' });
    expect(crumbs[2]).toEqual({ level: 2, label: 'Task 1', kind: 'task', id: 't1', reportId: 'r1' });
  });
});
