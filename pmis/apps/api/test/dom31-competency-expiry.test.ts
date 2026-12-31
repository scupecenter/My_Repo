import { describe, expect, it } from 'vitest';
import { trainingNeedsSummary, type TrainingNeed } from '../src/registers/competency.rules';

/** DOM-31: expired competency warns/blocks — radar 60/30/7 to holder
 * and manager, PTW guard on executor+supervisor, field assignment
 * warn/block, and this training-need list summary. */
const need = (days: number, manager: string | null = 'm1'): TrainingNeed => ({
  record_id: `r${days}`, competency: 'Working at height', competency_level: 'Practitioner',
  expiry_date: '2027-01-01', days_left: days, holder_user: 'u1', holder_name: 'Holder',
  manager_user: manager, manager_name: manager ? 'Manager' : null,
});

describe('DOM-31 training needs summary', () => {
  it('buckets expired and the 7/30/60 radar steps', () => {
    const s = trainingNeedsSummary([need(-3), need(0), need(7), need(30), need(60), need(90)]);
    expect(s).toEqual({
      total: 6, expired: 1, expiring_7: 2, expiring_30: 1,
      expiring_60: 1, without_manager: 0,
    });
  });
  it('counts needs with no manager to notify', () => {
    expect(trainingNeedsSummary([need(10, null)]).without_manager).toBe(1);
  });
  it('empty list is all zero', () => {
    expect(trainingNeedsSummary([]).total).toBe(0);
  });
});
