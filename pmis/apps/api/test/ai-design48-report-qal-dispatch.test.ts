import { describe, expect, it } from 'vitest';
import { REPORT_QAL_SURFACE, dispatchReportQal } from '../src/ai-design48/report-qal.dispatch';
describe('design48 report-qal service dispatch', () => {
  it('surface carries 7 items and composition', () => {
    expect(REPORT_QAL_SURFACE.items).toHaveLength(7);
    expect(REPORT_QAL_SURFACE.settings.composition.version).toBe(1);
  });
  it('AI-03.17 ambiguous request asks, never auto-applies', () => {
    expect((dispatchReportQal('classify-request', { text: 'صحّح الرقم' }) as { intent: string }).intent).toBe('ambiguous');
    expect((dispatchReportQal('may-apply', { text: 'صحّح الرقم' }) as { allowed: boolean }).allowed).toBe(false);
    expect((dispatchReportQal('may-apply', { text: 'صحّح الرقم', confirmedIntent: 'edit-report' }) as { allowed: boolean }).allowed).toBe(true);
  });
  it('QAL entry rules and content-free analytics', () => {
    expect((dispatchReportQal('entry-mode', { surface: { kind: 'web-wide', primaryActionVisible: true, modalOpen: false } }) as { mode: string }).mode).toBe('header-panel');
    expect((dispatchReportQal('transition-ms', { prefersReducedMotion: true }) as { ms: number }).ms).toBe(0);
    expect(() => dispatchReportQal('aggregate-usage', { events: [{ type: 'open', surface: 'web', at: 'x', question: 'secret' }] })).toThrow();
  });
});
