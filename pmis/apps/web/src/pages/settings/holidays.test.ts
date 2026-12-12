import { describe, expect, it } from 'vitest';
import { monthRows } from './Calendar';

describe('SET-PROP-10 working calendar summary', () => {
  it('counts working days per month from weekend days and holidays', () => {
    // 2026: Friday and Saturday are the weekend. February 2026 has 28 days and 8 Fridays/Saturdays.
    const rows = monthRows(2026, [5, 6], ['2026-02-02']);
    expect(rows).toHaveLength(12);
    const feb = rows[1]!;
    expect(feb).toEqual({ month: 1, days: 28, weekend: 8, holidays: 1, working: 19 });
  });
  it('counts a holiday on a weekend day once, as a weekend day', () => {
    const feb = monthRows(2026, [5, 6], ['2026-02-06'])[1]!; // 6 Feb 2026 is a Friday
    expect(feb.holidays).toBe(0);
    expect(feb.working).toBe(20);
  });
  it('handles a leap year and a one day weekend', () => {
    const feb = monthRows(2028, [5], [])[1]!;
    expect(feb.days).toBe(29);
    expect(feb.weekend + feb.working).toBe(29);
  });
});
