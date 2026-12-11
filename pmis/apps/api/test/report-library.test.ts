import { describe, expect, it } from 'vitest';
import { buildFolderTree, filterLibraryReports, isValidFolderName, normalizeTagSlug, type LibraryFolderRow } from '../src/reports/report-library';

describe('report library slugs', () => {
  it('lower-cases and dashes a tag name', () => {
    expect(normalizeTagSlug('Monthly Finance')).toBe('monthly-finance');
    expect(normalizeTagSlug('  Permits & HSE! ')).toBe('permits-hse');
    expect(normalizeTagSlug('Q1--2026')).toBe('q1-2026');
  });
  it('needs a letter or a digit', () => {
    expect(normalizeTagSlug('---')).toBe('');
    expect(normalizeTagSlug('')).toBe('');
  });
  it('a folder name is 1 to 80 characters', () => {
    expect(isValidFolderName('Finance')).toBe(true);
    expect(isValidFolderName('   ')).toBe(false);
    expect(isValidFolderName('x'.repeat(81))).toBe(false);
  });
});

const row = (id: string, parent_id: string | null, name: string, report_count: number): LibraryFolderRow => ({
  id, parent_id, name, slug: name.toLowerCase(), owner_id: null, report_count, row_version: 1,
});

describe('report folder tree', () => {
  it('nests children and rolls counts up from the subtree', () => {
    const tree = buildFolderTree([
      row('a', null, 'All', 1),
      row('b', 'a', 'Finance', 2),
      row('c', 'b', 'Monthly', 3),
      row('d', null, 'Empty', 0),
    ]);
    expect(tree.map((n) => n.name)).toEqual(['All', 'Empty']);
    expect(tree[0]?.report_count).toBe(6);
    expect(tree[0]?.children[0]?.name).toBe('Finance');
    expect(tree[0]?.children[0]?.report_count).toBe(5);
    expect(tree[0]?.children[0]?.children[0]?.report_count).toBe(3);
  });
  it('keeps an orphan at the root instead of dropping it', () => {
    const tree = buildFolderTree([row('x', 'missing', 'Orphan', 4)]);
    expect(tree.map((n) => n.name)).toEqual(['Orphan']);
    expect(tree[0]?.report_count).toBe(4);
  });
  it('sorts siblings by name', () => {
    const tree = buildFolderTree([row('b', null, 'Zulu', 0), row('a', null, 'Alpha', 0)]);
    expect(tree.map((n) => n.name)).toEqual(['Alpha', 'Zulu']);
  });
});

describe('report library text filter', () => {
  const items = [
    { id: '1', name: 'Open permits', screen_key: 'register-permits', folder: { id: 'f', name: 'Finance', slug: 'finance' }, tags: [{ id: 't', slug: 'monthly', name: 'Monthly' }], favourite: false, updated_at: '2026-12-01T00:00:00Z' },
    { id: '2', name: 'Site list', screen_key: 'register-sites', folder: null, tags: [], favourite: true, updated_at: '2026-12-02T00:00:00Z' },
  ];
  it('matches the report name, the folder name and a tag', () => {
    expect(filterLibraryReports(items, 'permits')).toHaveLength(1);
    expect(filterLibraryReports(items, 'finance')).toHaveLength(1);
    expect(filterLibraryReports(items, 'monthly')).toHaveLength(1);
    expect(filterLibraryReports(items, 'nope')).toHaveLength(0);
  });
  it('an empty query returns everything', () => {
    expect(filterLibraryReports(items, '  ')).toHaveLength(2);
  });
});
