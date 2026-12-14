/**
 * Service wiring for the report dialogue + quick-access slice (AI-03.17,
 * QAL-08, QAL-19, QAL-22, QAL-24, QAL-25, QAL-28): one dispatch table the
 * HTTP service calls after the permission check. Analytics carry counts
 * only, never question content; no new tables, no new RLS surface.
 */
import {
  QAL_COMPOSITION, QAL_PERF_BUDGET, QAL_PERMISSIONS, aggregateQal, approveFromNotification,
  askEntryMode, assertNoContent, classifyReportRequest, contextReturnLink,
  floatingEntryAllowed, localSuggestions, mayApplyReportRequest, transitionMs,
} from './report-qal';
import type { ContextReturn, QalEvent, ReportIntent, SurfaceState } from './report-qal';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const REPORT_QAL_SURFACE = {
  group: 'report-qal',
  items: ['AI-03.17', 'QAL-08', 'QAL-19', 'QAL-22', 'QAL-24', 'QAL-25', 'QAL-28'],
  route: 'ai/design48/report-qal',
  module: 'ai',
  permissions: QAL_PERMISSIONS,
  settings: { floatingEnabled: true, excludedSurfaces: [] as string[], perfBudget: QAL_PERF_BUDGET, composition: QAL_COMPOSITION },
  operations: [
    'classify-request', 'may-apply', 'context-link', 'approve-from-notification',
    'floating-entry', 'entry-mode', 'transition-ms', 'suggestions', 'aggregate-usage',
  ],
  outOfScope: ['does not silently correct source data', 'analytics never carry question content'],
} as const;

export const REPORT_QAL_WRITE_OPS: string[] = ['approve-from-notification'];

export function dispatchReportQal(op: string, body: Body): unknown {
  switch (op) {
    case 'classify-request': return classifyReportRequest(v<string>(body, 'text'));
    case 'may-apply':
      return { allowed: mayApplyReportRequest(v<string>(body, 'text'), body.confirmedIntent as ReportIntent | undefined) };
    case 'context-link': return { route: contextReturnLink(v<ContextReturn>(body, 'context')) };
    case 'approve-from-notification':
      return approveFromNotification(v<ContextReturn>(body, 'context'), v(body, 'decision'),
        v<string>(body, 'permission'), v<string[]>(body, 'permissions'));
    case 'floating-entry':
      return {
        allowed: floatingEntryAllowed(v<SurfaceState>(body, 'surface'),
          (body.settings as { floatingEnabled: boolean; excludedSurfaces: string[] }) ?? { floatingEnabled: true, excludedSurfaces: [] }),
      };
    case 'entry-mode': return { mode: askEntryMode(v<SurfaceState>(body, 'surface')) };
    case 'transition-ms':
      return { ms: transitionMs(body.prefersReducedMotion === true, (body.requested as number) ?? 200) };
    case 'suggestions':
      return { suggestions: localSuggestions(v<string[]>(body, 'history'), v<string>(body, 'prefix')) };
    case 'aggregate-usage': {
      const events = v<Array<QalEvent & Record<string, unknown>>>(body, 'events');
      for (const event of events) assertNoContent(event);
      return { counts: aggregateQal(events) };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
