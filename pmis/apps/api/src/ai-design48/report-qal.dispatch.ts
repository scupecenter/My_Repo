import {
  QAL_COMPOSITION, QAL_PERF_BUDGET, aggregateQal, askEntryMode, assertNoContent,
  classifyReportRequest, contextReturnLink, floatingEntryAllowed, localSuggestions,
  mayApplyReportRequest, transitionMs,
} from './report-qal';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const REPORT_QAL_OPS: Ai48Op[] = [
  { op: 'classify-request', item: 'AI-03.17', write: true, fields: [f('text', 'Request', 'الطلب', 'textarea'), f('reportId', 'Report id', 'معرف التقرير')] },
  { op: 'confirm-intent', item: 'AI-03.17', write: true, fields: [f('recordId', 'Clarification record id', 'معرف سجل التوضيح'), f('intent', 'Confirmed intent', 'القصد المؤكد', 'select', ['edit-report', 'correct-data'])] },
  { op: 'approve-from-notification', item: 'QAL-08', write: true, fields: [f('recordId', 'Approval record id', 'معرف سجل الموافقة'), f('decision', 'Decision', 'القرار', 'select', ['approved', 'rejected']), f('reason', 'Reason', 'السبب')] },
  { op: 'entry-mode', item: 'QAL-19', write: false, fields: [f('surface', 'Surface', 'السطح', 'select', ['web-wide', 'web-narrow', 'mobile', 'connect', 'field'])] },
  { op: 'transition-ms', item: 'QAL-22', write: false, fields: [f('reducedMotion', 'Reduced motion', 'تقليل الحركة', 'boolean')] },
  { op: 'suggestions', item: 'QAL-24', write: false, fields: [f('prefix', 'Prefix', 'البادئة')] },
  { op: 'usage-event', item: 'QAL-25', write: true, fields: [f('type', 'Event', 'الحدث', 'select', ['open', 'close', 'blocked']), f('surface', 'Surface', 'السطح')] },
  { op: 'usage-aggregate', item: 'QAL-25', write: false, fields: [] },
  { op: 'composition', item: 'QAL-28', write: true, fields: [f('reason', 'Change reason', 'سبب التغيير')] },
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);

export async function runReportQal(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = REPORT_QAL_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  switch (op) {
    case 'classify-request': {
      const result = classifyReportRequest(str(body, 'text'));
      const record = await store.saveRecord({ item: 'AI-03.17', kind: 'report-clarification', title: str(body, 'text').slice(0, 120),
        payload: { ...result, mayApply: mayApplyReportRequest(str(body, 'text')) },
        status: result.intent === 'ambiguous' ? 'pending' : 'done',
        links: optStr(body, 'reportId') ? [{ type: 'report', id: optStr(body, 'reportId')! }] : [] });
      return { ...result, mayApply: mayApplyReportRequest(str(body, 'text')), record };
    }
    case 'confirm-intent': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const intent = str(body, 'intent');
      const record = await store.transition(rec.id, 'done', `confirmed intent ${intent}`, { confirmedIntent: intent });
      return { intent, route: contextReturnLink({ contextType: 'reports', contextId: rec.id, route: '/reports' }), record };
    }
    case 'approve-from-notification': {
      if (!ctx.grants.includes('reports.approve') && !ctx.grants.includes('ai.approve') && !ctx.scope.is_admin) {
        throw new Error('missing permission reports.approve (or ai.approve)');
      }
      const rec = await store.getRecord(str(body, 'recordId'));
      const diff = (rec.payload.diff as unknown) ?? rec.payload;
      const record = await store.transition(rec.id, str(body, 'decision'), str(body, 'reason'), { diffShown: diff });
      return { diff, route: contextReturnLink({ contextType: 'ai/design48/report-qal', contextId: rec.id, route: '/ai/design48/report-qal', approvalId: rec.id }), record };
    }
    case 'entry-mode': {
      const surface = { kind: str(body, 'surface') as never, primaryActionVisible: false, modalOpen: false };
      return { mode: askEntryMode(surface),
        floatingAllowed: floatingEntryAllowed(surface, { floatingEnabled: settings.floatingEnabled !== false,
          excludedSurfaces: (settings.excludedSurfaces as string[]) ?? [] }),
        pillPx: 48, insetPx: 16, perfBudget: QAL_PERF_BUDGET };
    }
    case 'transition-ms': {
      const reduced = body.reducedMotion === true;
      return { transitionMs: reduced ? Math.min(Number(settings.reducedMotionMs ?? 80), 80) : transitionMs(false, Number(settings.transitionMs ?? 200)) };
    }
    case 'suggestions': {
      const history = (await store.listRecords('AI-03.17', 'report-clarification', null, 50)).map((r) => r.title);
      return { suggestions: localSuggestions(history, str(body, 'prefix'), Number(settings.maxSuggestions ?? 8)) };
    }
    case 'usage-event': {
      assertNoContent(body);
      const record = await store.saveRecord({ item: 'QAL-25', kind: 'usage-event', title: str(body, 'surface'),
        payload: { type: str(body, 'type'), surface: str(body, 'surface'), at: new Date().toISOString() }, status: 'done' });
      return { record };
    }
    case 'usage-aggregate': {
      const events = (await store.listRecords('QAL-25', 'usage-event', null, 200))
        .map((r) => r.payload as { type: 'open' | 'close' | 'blocked'; surface: string; at: string });
      return { aggregate: aggregateQal(events), retentionDays: settings.analyticsRetentionDays ?? 90 };
    }
    case 'composition': {
      const record = await store.saveRecord({ item: 'QAL-28', kind: 'composition-version', title: `QAL composition v${QAL_COMPOSITION.version}`,
        payload: { composition: QAL_COMPOSITION, reason: str(body, 'reason') }, status: 'done' });
      return { composition: QAL_COMPOSITION, record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
