/**
 * AI design-only completion slice (report dialogue + quick-access layer):
 * AI-03.17, QAL-08, QAL-19, QAL-22, QAL-24, QAL-25, QAL-28.
 * Pure UI-contract logic shared by web/mobile clients.
 */
export const QAL_PERMISSIONS = ['ai.ask.use', 'ai.report.edit', 'ai.data.correct', 'ai.qal.analytics.read'] as const;

// AI-03.17 ambiguous "fix the number" must ask: display/format or source data?
export type ReportIntent = 'edit-report' | 'correct-data' | 'ambiguous';
export function classifyReportRequest(text: string): { intent: ReportIntent; clarification?: string } {
  const dataWords = /(source data|underlying data|البيانات المصدر|بيانات المصدر|القيمة الأصلية)/i;
  const reportWords = /(format|layout|column|chart|title|تنسيق|عرض|عمود|رسم|عنوان)/i;
  if (dataWords.test(text)) return { intent: 'correct-data' };
  if (reportWords.test(text)) return { intent: 'edit-report' };
  if (/(fix|correct|صحّح|صحح|عدّل|عدل)/i.test(text)) {
    return { intent: 'ambiguous', clarification: 'تصحيح العرض/الصيغة أم تصحيح البيانات المصدر؟' };
  }
  return { intent: 'edit-report' };
}
export function mayApplyReportRequest(text: string, confirmedIntent?: ReportIntent): boolean {
  const { intent } = classifyReportRequest(text);
  if (intent === 'ambiguous') return confirmedIntent === 'edit-report' || confirmedIntent === 'correct-data';
  return true;
}

// QAL-08 results/approvals return to their original context via notifications.
export interface ContextReturn { contextType: string; contextId: string; route: string; approvalId?: string }
export function contextReturnLink(input: ContextReturn): string {
  const base = `/${input.contextType}/${encodeURIComponent(input.contextId)}`;
  return input.approvalId ? `${base}?approval=${encodeURIComponent(input.approvalId)}&from=notification` : `${base}?from=notification`;
}
export function approveFromNotification(input: ContextReturn, decision: 'approve' | 'reject', permission: string, permissions: string[]): { allowed: boolean; route: string } {
  return { allowed: permissions.includes(permission), route: contextReturnLink(input) };
}

// QAL-19 restricted floating entry: mobile/Connect/field or narrow web, never covering a primary action.
export interface SurfaceState { kind: 'web-wide' | 'web-narrow' | 'mobile' | 'connect' | 'field'; primaryActionVisible: boolean; modalOpen: boolean }
export function floatingEntryAllowed(surface: SurfaceState, settings: { floatingEnabled: boolean; excludedSurfaces: string[] }): boolean {
  if (!settings.floatingEnabled || settings.excludedSurfaces.includes(surface.kind)) return false;
  if (surface.kind === 'web-wide') return false; // fixed header entry + side panel instead
  if (surface.modalOpen) return false;
  return true;
}
export function askEntryMode(surface: SurfaceState): 'header-panel' | 'floating-bottom-panel' {
  return surface.kind === 'web-wide' ? 'header-panel' : 'floating-bottom-panel';
}
// QAL-22 reduced motion: 160-220ms light transition, none under prefers-reduced-motion.
export function transitionMs(prefersReducedMotion: boolean, requested = 200): number {
  if (prefersReducedMotion) return 0;
  return Math.min(220, Math.max(160, requested));
}
// QAL-24 performance: one light entry component, lazy load on first interaction, local suggestions.
export const QAL_PERF_BUDGET = { entryComponentKb: 15, lazyLoadOn: 'first-interaction', suggestions: 'local-first', maxSuggestions: 8 } as const;
export function localSuggestions(history: string[], prefix: string, max: number = QAL_PERF_BUDGET.maxSuggestions): string[] {
  const seen = new Set<string>();
  return history.filter((h) => h.toLowerCase().startsWith(prefix.toLowerCase()) && !seen.has(h) && seen.add(h)).slice(0, max);
}
// QAL-25 aggregate usage analytics: counts only, never question content.
export interface QalEvent { type: 'open' | 'close' | 'blocked'; surface: string; at: string }
export function aggregateQal(events: QalEvent[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const e of events) {
    const bucket = out[e.surface] ?? (out[e.surface] = {});
    bucket[e.type] = (bucket[e.type] ?? 0) + 1;
  }
  return out;
}
export function assertNoContent(event: Record<string, unknown>): void {
  for (const key of ['question', 'prompt', 'content', 'text', 'answer']) {
    if (key in event) throw new Error(`analytics event must not carry ${key}`);
  }
}
// QAL-28 composition version: any future change bumps this section + version together.
export const QAL_COMPOSITION = {
  version: 1,
  entry: 'single-ask-entry', panel: 'contextual', shortcut: 'mod+k',
  surfaces: ['web-wide', 'web-narrow', 'mobile', 'connect', 'field'],
  changeRule: 'edit this composition object and bump version in the same change',
} as const;
