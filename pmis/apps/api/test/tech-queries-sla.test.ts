import { describe, expect, it } from 'vitest';
import { TECH_QUERY_POLICY_DEFAULT, techQuerySla } from '../src/registers/tech-queries-sla';

describe('techQuerySla', () => {
  const on = { ...TECH_QUERY_POLICY_DEFAULT, enabled: true };
  it('uses the earlier of due date and review SLA, warns and blocks the linked task', () => {
    expect(techQuerySla({ status: 'Submitted', submitted_date: '2026-12-01', due_date: '2026-12-20', task_code: 'T1' }, on, '2026-12-12'))
      .toEqual({ open: true, due_date: '2026-12-15', days_left: 3, breached: false, warn: true, blocks_linked_task: true });
  });
  it('closed statuses neither breach nor block, and the policy is off by default', () => {
    expect(techQuerySla({ status: 'Approved', due_date: '2026-12-01', task_code: 'T1' }, on, '2026-12-12').breached).toBe(false);
    expect(techQuerySla({ status: 'Open', due_date: '2026-12-01', task_code: 'T1' }, TECH_QUERY_POLICY_DEFAULT, '2026-12-12').blocks_linked_task).toBe(false);
  });
});
