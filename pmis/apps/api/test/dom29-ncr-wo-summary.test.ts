import { describe, expect, it } from 'vitest';
import { REPORTS, reportByKey, sourceKindOf } from '../src/reports/report-catalogue';
import { ncrEscalationReport, type NcrReportRow } from '../src/registers/initiation-quality.rules';
import { workOrderSummary } from '../src/registers/work-orders.rules';

/** DOM-29: NCR report + work order summary are shown (register strips,
 * dashboard cards) and registered as Report Center sources; repeat NCR
 * feeds the vendor scorecard (migration 202612312010). */
describe('DOM-29 report center sources', () => {
  it('registers both summaries as ready report sources', () => {
    const ncr = reportByKey('ncr_report');
    const wo = reportByKey('work_order_summary');
    expect(ncr?.register).toBe('quality');
    expect(ncr && sourceKindOf(ncr)).toBe('ncr_report');
    expect(wo?.register).toBe('corrective_work_orders');
    expect(wo && sourceKindOf(wo)).toBe('work_order_summary');
    expect(REPORTS.filter((r) => r.key === 'ncr_report')).toHaveLength(1);
    expect(REPORTS.filter((r) => r.key === 'work_order_summary')).toHaveLength(1);
  });

  it('strip numbers come from the same report the endpoint returns', () => {
    const row = (code: string, due: string): NcrReportRow => ({
      code, severity: 'major', status: 'Open', state: 'approved',
      due_date: due, raised_date: '2026-12-01', linked_record: null,
      site_code: 'TRP-001', contractor: 'Acme',
    });
    const report = ncrEscalationReport(
      [row('NCR-1', '2026-12-10'), row('NCR-2', '2027-01-10'), row('NCR-3', '2027-01-12')],
      '2026-12-31', { recurrence_escalation_count: 3 });
    expect(report.open).toHaveLength(3);
    expect(report.overdue.map((r) => r.code)).toEqual(['NCR-1']);
    expect(report.repeat_groups).toHaveLength(1);
    expect(report.by_contractor).toEqual({ Acme: 3 });
  });

  it('work order summary counts open and SLA-breached from live rows', () => {
    const s = workOrderSummary([
      { status: 'Open', priority: 'High', executor_type: 'Internal', sla_due_date: '2026-12-01' },
      { status: 'Closed', priority: 'Low', executor_type: 'Internal' },
    ], '2026-12-31');
    expect(s.total).toBe(2);
    expect(s.open).toBe(1);
    expect(s.closed).toBe(1);
    expect(s.sla_breached).toBe(1);
  });
});
