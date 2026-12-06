import { describe, expect, it } from 'vitest';
import { asOfSql } from '../src/dashboard/dashboard-ops.service';

describe('asOfSql (DB-P10b step 3)', () => {
  it('is today when there is no date, a bad date or a day that is not in the past', () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const v of [undefined, null, '', 'yesterday', '2026-13', today, '2999-01-01']) {
      const a = asOfSql(v);
      expect(a.ref).toBeNull();
      expect(a.day.sql).toBe('CURRENT_DATE');
    }
  });
  it('rebuilds for a past day', () => {
    const a = asOfSql('2020-01-15');
    expect(a.ref).toBe('2020-01-15');
    expect(a.day.values).toEqual(['2020-01-15']);
    expect(a.cut.values).toEqual(['2020-01-15']);
  });
});
