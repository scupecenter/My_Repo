import { describe, expect, it } from 'vitest';
import {
  REPORT_QC_DEFAULTS, classifyCorrectionRequest, correctionRoute, decideQuarantine,
  entersOfficialReport, officialReportRows, quarantineQueue, type QuarantineItem,
} from '../src/reports/report-qc-quarantine.rules';

const item: QuarantineItem = { record_id: 'r1', reason: 'duplicate_suspect', owner: 'qc-lead', state: 'quarantined', quarantined_at: '2026-12-10T00:00:00Z', sla_hours: 24 };
describe('AI-03.17/AI-04.04 (off by default)', () => {
  it('defaults off; ambiguous correction clarifies before any edit', () => {
    expect(Object.values(REPORT_QC_DEFAULTS).every((s) => s.enabled === false)).toBe(true);
    for (const t of ['fix the number', 'صحّح الرقم']) {
      const c = classifyCorrectionRequest(t);
      expect(c.target).toBe('needs_clarification');
      expect(c.may_edit_data).toBe(false); expect(c.may_edit_definition).toBe(false);
      expect(correctionRoute(t).route).toBe('clarify');
    }
    expect(correctionRoute('fix the formula column').route).toBe('edit_definition');
    const data = correctionRoute('correct the source data record');
    expect(data.route).toBe('propose_data_change'); expect(data.direct_data_edit).toBe(false);
  });
  it('quarantined record excluded from official report, visible in review queue with SLA/escalation', () => {
    expect(entersOfficialReport(item)).toBe(false);
    const rows = officialReportRows([{ record_id: 'r1' }, { record_id: 'r2' }], [item]);
    expect(rows.included.map((r) => r.record_id)).toEqual(['r2']);
    expect(rows.excluded_ids).toEqual(['r1']);
    const q = quarantineQueue([item], '2026-12-14T00:00:00Z');
    expect(q[0]?.overdue).toBe(true); expect(q[0]?.escalate).toBe(true);
    expect(q[0]?.item.owner).toBe('qc-lead');
  });
  it('only a human decision with a note releases; no silent or double decision', () => {
    expect(decideQuarantine(item, 'released', '', 'ok').ok).toBe(false);
    expect(decideQuarantine(item, 'released', 'u1', ' ').ok).toBe(false);
    const done = decideQuarantine(item, 'released', 'u1', 'verified against source');
    expect(done.ok).toBe(true); expect(entersOfficialReport(done.item)).toBe(true);
    expect(decideQuarantine(done.item, 'rejected', 'u2', 'again').reason).toBe('already_decided');
  });
});
