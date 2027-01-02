import { describe, expect, it } from 'vitest';
import { aggregateQal, askEntryMode, assertNoContent, classifyReportRequest, contextReturnLink, floatingEntryAllowed, localSuggestions, mayApplyReportRequest, transitionMs } from '../src/ai-design48/report-qal';
describe('design48 report-qal', () => {
  it('AI-03.17 ambiguous fix asks clarification and does not auto-apply', () => {
    expect(classifyReportRequest('صحّح الرقم').intent).toBe('ambiguous');
    expect(mayApplyReportRequest('صحّح الرقم')).toBe(false);
    expect(mayApplyReportRequest('صحّح الرقم', 'edit-report')).toBe(true);
    expect(classifyReportRequest('change the column format').intent).toBe('edit-report');
  });
  it('QAL-08/19 context return and restricted floating entry', () => {
    expect(contextReturnLink({ contextType: 'reports', contextId: 'r 1', route: '', approvalId: 'a1' })).toContain('approval=a1');
    const settings = { floatingEnabled: true, excludedSurfaces: [] as string[] };
    expect(floatingEntryAllowed({ kind: 'web-wide', primaryActionVisible: true, modalOpen: false }, settings)).toBe(false);
    expect(floatingEntryAllowed({ kind: 'mobile', primaryActionVisible: true, modalOpen: false }, settings)).toBe(true);
    expect(floatingEntryAllowed({ kind: 'mobile', primaryActionVisible: true, modalOpen: true }, settings)).toBe(false);
    expect(askEntryMode({ kind: 'web-wide', primaryActionVisible: true, modalOpen: false })).toBe('header-panel');
  });
  it('QAL-22/24/25 motion, local suggestions, aggregate-only analytics', () => {
    expect(transitionMs(true)).toBe(0); expect(transitionMs(false, 500)).toBe(220); expect(transitionMs(false, 10)).toBe(160);
    expect(localSuggestions(['late sites', 'late tasks', 'late sites'], 'late')).toEqual(['late sites', 'late tasks']);
    expect(aggregateQal([{ type: 'open', surface: 'mobile', at: '' }, { type: 'open', surface: 'mobile', at: '' }])).toEqual({ mobile: { open: 2 } });
    expect(() => assertNoContent({ type: 'open', question: 'secret' })).toThrow();
  });
});
