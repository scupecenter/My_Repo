import { describe, expect, it } from 'vitest';
import { customWidgetSchema, customWidgetsPutSchema } from '../src/dashboard/custom-widgets.schema';

/** Custom widgets: the overdue share measure and the list and map charts. Pure checks, no database. */
const base = { code: 'custom_1', name_en: 'Overdue snags', register_key: 'snags' };

describe('custom widget schema', () => {
  it('accepts the overdue share measure with its own SLA days', () => {
    const r = customWidgetSchema.safeParse({ ...base, measure: 'overdue_share', sla_days: 14 });
    expect(r.success).toBe(true);
  });

  it('keeps the SLA days between 1 and 365 whole days', () => {
    for (const bad of [0, 366, 1.5, -3]) {
      expect(customWidgetSchema.safeParse({ ...base, measure: 'overdue_share', sla_days: bad }).success, String(bad)).toBe(false);
    }
    for (const ok of [1, 365]) {
      expect(customWidgetSchema.safeParse({ ...base, measure: 'overdue_share', sla_days: ok }).success, String(ok)).toBe(true);
    }
  });

  it('accepts the list and map charts, and still refuses an unknown chart or measure', () => {
    for (const chart of ['none', 'bar', 'donut', 'list', 'map']) {
      expect(customWidgetSchema.safeParse({ ...base, measure: 'count', chart }).success, chart).toBe(true);
    }
    expect(customWidgetSchema.safeParse({ ...base, measure: 'count', chart: 'pie' }).success).toBe(false);
    expect(customWidgetSchema.safeParse({ ...base, measure: 'median' }).success).toBe(false);
  });

  it('the chart defaults to none and unknown keys are refused', () => {
    const r = customWidgetSchema.parse({ ...base, measure: 'count' });
    expect(r.chart).toBe('none');
    expect(customWidgetSchema.safeParse({ ...base, measure: 'count', extra: 1 }).success).toBe(false);
  });

  it('the PUT body needs a reason and at most 30 items', () => {
    const item = { ...base, measure: 'count' };
    expect(customWidgetsPutSchema.safeParse({ reason: 'ok', items: [item] }).success).toBe(false);
    expect(customWidgetsPutSchema.safeParse({ reason: 'Add the widget', items: [item] }).success).toBe(true);
    const many = Array.from({ length: 31 }, (_, i) => ({ ...item, code: `custom_${i + 1}` }));
    expect(customWidgetsPutSchema.safeParse({ reason: 'Add the widget', items: many }).success).toBe(false);
  });
});
