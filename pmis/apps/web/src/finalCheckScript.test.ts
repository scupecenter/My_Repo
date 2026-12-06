import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool without types
import { buildReport } from '../../../tools/final-check.mjs';

const links = [
  { register_key: 'a', field_code: 'x_id', target_register: 'b', enforce: true, is_active: true },
  { register_key: 'c', field_code: 'y_id', target_register: 'b', enforce: false, is_active: true },
];
describe('final-check report', () => {
  it('marks broken records and an enforced link with broken records as FAIL', () => {
    const r = buildReport({ links, orphans: [{ register_key: 'a', field_code: 'x_id', target_register: 'b', rows_with_value: 4, orphan_rows: 1 }, { register_key: 'c', field_code: 'y_id', target_register: 'b', rows_with_value: 2, orphan_rows: 0 }], suspects: [], unlinked: [{ register_key: 'z' }] });
    const s = Object.fromEntries(r.checks.map((c: { id: string; status: string }) => [c.id, c.status]));
    expect(s).toMatchObject({ orphan_links: 'FAIL', on_off_consistency: 'FAIL', registers_without_links: 'REVIEW', text_fields_that_look_like_links: 'OK', visibility_guard: 'SKIPPED' });
    expect(r.checks[3].items.join()).toContain('can be switched on: c.y_id');
  });
  it('is all OK on clean data', () => {
    const r = buildReport({ links: [], orphans: [], suspects: [], unlinked: [] });
    expect(r.checks.filter((c: { status: string }) => c.status !== 'OK' && c.status !== 'SKIPPED')).toEqual([]);
  });
});
