import { describe, expect, it } from 'vitest';
import { DUE_DATE_ESCALATION_DEFAULT, inQuietHours, overdueAction } from '../src/jobs/due-date-escalation';

describe('due date escalation (9886)', () => {
  const on = { ...DUE_DATE_ESCALATION_DEFAULT, enabled: true };
  it('quiet hours wrap midnight', () => {
    expect(inQuietHours(23, on)).toBe(true); expect(inQuietHours(6, on)).toBe(true); expect(inQuietHours(9, on)).toBe(false);
  });
  it('holder at buckets, escalation after the threshold, off by default', () => {
    expect(overdueAction(1, 9, on)).toEqual({ notify_holder: true, escalate: false });
    expect(overdueAction(3, 9, on)).toEqual({ notify_holder: true, escalate: true });
    expect(overdueAction(3, 23, on)).toEqual({ notify_holder: false, escalate: false });
    expect(overdueAction(3, 9, DUE_DATE_ESCALATION_DEFAULT).notify_holder).toBe(false);
  });
});
