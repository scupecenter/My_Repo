import { describe, expect, it } from 'vitest';
import { columnFull, filterRows, grantDiff, grantKey as k, rowFull, setColumn, setRow, startFrom } from './profileGrid';

const rows = [
  { key: 'sites', name: 'Sites', allowed: ['view', 'edit'] },
  { key: 'risks', name: 'Risks register', allowed: ['view'] },
];

describe('profile grid helpers (N-043)', () => {
  it('searches by name or key', () => {
    expect(filterRows(rows, 'RISK').map((r) => r.key)).toEqual(['risks']);
    expect(filterRows(rows, 'sit').map((r) => r.key)).toEqual(['sites']);
    expect(filterRows(rows, ' ').length).toBe(2);
  });
  it('selects a row and a column, only where the action is allowed', () => {
    const a = setRow(new Set<string>(), rows[0], true);
    expect([...a].sort()).toEqual([k('sites', 'edit'), k('sites', 'view')]);
    expect(rowFull(a, rows[0])).toBe(true);
    const b = setColumn(new Set<string>(), rows, 'view', true);
    expect([...b].sort()).toEqual([k('risks', 'view'), k('sites', 'view')]);
    expect(columnFull(b, rows, 'view')).toBe(true);
    expect(columnFull(b, rows, 'edit')).toBe(false);
    expect(setColumn(b, rows, 'edit', true).has(k('risks', 'edit'))).toBe(false);
    expect(setRow(a, rows[0], false).size).toBe(0);
  });
  it('shows the difference before a save', () => {
    const d = grantDiff(new Set([k('sites', 'view'), k('sites', 'edit')]), new Set([k('sites', 'view'), k('risks', 'view')]));
    expect(d.added).toEqual([k('risks', 'view')]);
    expect(d.removed).toEqual([k('sites', 'edit')]);
  });
  it('starts from another profile and drops boxes the catalogue does not allow', () => {
    const s = startFrom([{ module_key: 'sites', action: 'view' }, { module_key: 'risks', action: 'edit' }, { module_key: 'gone', action: 'view' }], rows);
    expect([...s]).toEqual([k('sites', 'view')]);
  });
});
