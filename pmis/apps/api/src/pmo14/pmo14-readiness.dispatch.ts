import {
  assetLifecycle, contractExtraction, coverageLayer, decisionRegister, dependencyImpact,
  documentClassification, fieldPhotoAnalysis, gateFeasibilityReview, gridPowerNaming,
  plcChangeImpact, predictiveHealth, readinessGate, recordTimeline, siteEsg,
} from './pmo14-readiness.rules';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from '../ai-design48/persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const PMO14_READINESS_OPS: Ai48Op[] = [
  { op: 'dependency-impact', item: 'APPROVED-04', write: true, fields: [f('changed', 'Changed node', 'العقدة المتغيرة'), f('edges', 'Edges (from|to|project|lagDays per line)', 'العلاقات', 'textarea')] },
  { op: 'grid-power-naming', item: 'APPROVED-08', write: true, fields: [f('text', 'Test/source text to check', 'النص للفحص', 'textarea')] },
  { op: 'predictive-health', item: 'APPROVED-16', write: true, fields: [f('signals', 'Signals (name|value|weight|higher-better-or-lower-better|warnAt per line)', 'الإشارات', 'textarea')] },
  { op: 'readiness-gate', item: 'APPROVED-18', write: true, fields: [f('siteId', 'Site id', 'معرف الموقع'), f('checks', 'Checks (name|ready true/false|evidence|owner per line)', 'الفحوصات', 'textarea')] },
  { op: 'decision-register', item: 'APPROVED-25', write: true, fields: [f('rows', 'Decisions (id|gate|decision|decidedAt|evidence per line)', 'القرارات', 'textarea')] },
  { op: 'coverage-layer', item: 'APPROVED-33', write: true, fields: [f('cells', 'Cells (id|covered true/false|source|asOf per line)', 'الخلايا', 'textarea')] },
  { op: 'site-esg', item: 'APPROVED-34', write: true, fields: [f('siteId', 'Site id', 'معرف الموقع'), f('metrics', 'Metrics (name|value|unit|limit|lowerBetter true/false per line)', 'المؤشرات', 'textarea')] },
  { op: 'asset-lifecycle', item: 'APPROVED-35', write: true, fields: [f('assetId', 'Asset id', 'معرف الأصل'), f('siteId', 'Site id', 'معرف الموقع'), f('installedAt', 'Installed at ISO', 'تاريخ التركيب'), f('warrantyMonths', 'Warranty months', 'أشهر الضمان', 'number'), f('maintenanceEveryMonths', 'Maintenance every months', 'الصيانة كل أشهر', 'number')] },
  { op: 'contract-extraction', item: 'AI-06.01', write: true, fields: [f('contractId', 'Contract id', 'معرف العقد'), f('clauses', 'Clauses (kind|text|page|paragraph|confidence per line)', 'البنود', 'textarea')] },
  { op: 'document-classification', item: 'AI-06.04', write: true, fields: [f('documentId', 'Document id', 'معرف المستند'), f('accessible', 'Caller can access document', 'للمستدعي وصول', 'boolean'), f('proposals', 'Proposals (tag|linkType|linkId|confidence per line)', 'المقترحات', 'textarea')] },
  { op: 'record-timeline', item: 'AI-06.05', write: true, fields: [f('recordId', 'Record id', 'معرف السجل'), f('events', 'Events (at|title|documentId|approved true/false per line)', 'الأحداث', 'textarea')] },
  { op: 'field-photo', item: 'AI-08.01', write: true, fields: [f('photoId', 'Photo id', 'معرف الصورة'), f('stage', 'Stage', 'المرحلة'), f('element', 'Element', 'العنصر'), f('confidence', 'Classification confidence 0..1', 'الثقة', 'number'), f('findings', 'Findings (kind|x|y|confidence per line)', 'الملاحظات', 'textarea')] },
  { op: 'plc-change-impact', item: 'PLC-072', write: true, fields: [f('changeId', 'Change id', 'معرف التغيير'), f('scopeChange', 'Scope change', 'تغيير النطاق', 'textarea'), f('days', 'Days impact', 'أثر الأيام', 'number'), f('cost', 'Cost impact', 'أثر الكلفة', 'number'), f('qualityRisk', 'Quality risk 0..100', 'خطر الجودة', 'number'), f('gates', 'Gates csv', 'البوابات'), f('milestones', 'Milestones csv', 'المعالم'), f('wbs', 'WBS csv', 'WBS'), f('contracts', 'Contracts csv', 'العقود'), f('approved', 'Approved by authorized decision', 'معتمد بقرار مخول', 'boolean')] },
  { op: 'gate-feasibility', item: 'PLC-073', write: true, fields: [f('gate', 'Mandatory gate', 'البوابة الإلزامية'), f('rationale', 'Updated rationale', 'المبرر المحدث', 'textarea'), f('previousRationale', 'Start rationale', 'مبرر البدء', 'textarea'), f('benefit', 'Benefit 0..100', 'المنفعة', 'number'), f('cost', 'Cost 0..100', 'الكلفة', 'number'), f('risk', 'Risk 0..100', 'الخطر', 'number')] },
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`missing number ${k}`); return v; };
const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
const lines = (b: Body, k: string): string[][] => str(b, k).split('\n').filter(Boolean).map((l) => l.split('|').map((x) => x.trim()));
const csv = (b: Body, k: string): string[] => optStr(b, k).split(',').map((x) => x.trim()).filter(Boolean);
const settingNum = (s: Record<string, unknown>, k: string, d: number): number => {
  const v = Number(s[k]); return Number.isFinite(v) ? v : d;
};

export async function runPmo14Readiness(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body,
  settings: Record<string, unknown>): Promise<unknown> {
  const spec = PMO14_READINESS_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  // Item 5, deny by default: only an explicit stored enabled === true
  // activates the surface; missing/false/non-boolean refuses, as does the
  // kill switch.
  if (settings.enabled !== true || settings.killSwitch === true) throw new Error('pmo14 surface is disabled by stored settings');
  store.require(ctx, spec.item, 'edit');
  const save = async (kind: string, title: string, payload: Record<string, unknown>, status = 'done',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) => {
    const record = await store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt,
      project: optStr(body, 'project') || null });
    if (status === 'pending' || status === 'awaiting-approval') {
      await store.notify(record.id, ctx.scope.user_id, `PMO14 ${spec.item} needs review`, title, '/ai/design48/pmo14');
    }
    return record;
  };
  const minConfidence = settingNum(settings, 'minConfidence', 0.7);
  switch (op) {
    case 'dependency-impact': {
      const result = dependencyImpact(lines(body, 'edges').map(([from, to, project, lag]) =>
        ({ from: from!, to: to!, project: project ?? '', lagDays: Number(lag ?? 0) })),
        str(body, 'changed'), settingNum(settings, 'dependencyMaxDepth', 10));
      const record = await save('dependency-impact', str(body, 'changed'), { ...result },
        result.decision === 'no-impact' ? 'done' : 'pending', [{ type: 'node', id: str(body, 'changed') }]);
      return { ...result, record };
    }
    case 'grid-power-naming': {
      const result = gridPowerNaming(str(body, 'text'));
      const record = await save('grid-power-naming', result.decision, { legacyCount: result.legacyCount, fixed: result.fixed, names: result.names });
      return { ...result, record };
    }
    case 'predictive-health': {
      const result = predictiveHealth(lines(body, 'signals').map(([name, value, weight, direction, warnAt]) =>
        ({ name: name!, value: Number(value ?? 0), weight: Number(weight ?? 1),
          direction: direction === 'lower-better' ? 'lower-better' as const : 'higher-better' as const,
          warnAt: Number(warnAt ?? 50) })), settingNum(settings, 'healthWarnBelow', 60));
      const record = await save('predictive-health', `health ${result.index}`, { ...result },
        result.decision === 'healthy' ? 'done' : 'pending');
      return { ...result, record };
    }
    case 'readiness-gate': {
      const required = Array.isArray(settings.readinessRequired) && settings.readinessRequired.length
        ? settings.readinessRequired.map(String) : ['grid_power', 'optical_fiber', 'materials', 'permits'];
      const result = readinessGate(lines(body, 'checks').map(([name, ready, evidence, owner]) =>
        ({ name: name!, ready: ready === 'true', evidence: evidence ?? '', owner: owner ?? '' })), required);
      const record = await save('readiness-gate', str(body, 'siteId'), { ...result, required },
        result.onAirAllowed ? 'approved' : 'pending', [{ type: 'site', id: str(body, 'siteId') }]);
      return { ...result, record };
    }
    case 'decision-register': {
      const result = decisionRegister(lines(body, 'rows').map(([id, gate, decision, decidedAt, evidence]) =>
        ({ id: id!, gate: gate ?? '', decision: decision ?? '', decidedAt: decidedAt ?? '', evidence: evidence ?? '' })));
      const record = await save('decision-register', `decisions ${result.total}`, { ...result },
        result.evidencePack.exportable ? 'done' : 'pending');
      return { ...result, record };
    }
    case 'coverage-layer': {
      const result = coverageLayer(lines(body, 'cells').map(([id, covered, source, asOf]) =>
        ({ id: id!, covered: covered === 'true', source: source ?? '', asOf: asOf ?? '' })),
        settingNum(settings, 'coverageMinPct', 90));
      const record = await save('coverage-layer', `coverage ${result.pct}%`, { ...result },
        result.decision === 'coverage-ok' ? 'done' : 'pending');
      return { ...result, record };
    }
    case 'site-esg': {
      const result = siteEsg(lines(body, 'metrics').map(([name, value, unit, limit, lowerBetter]) =>
        ({ name: name!, value: Number(value ?? 0), unit: unit ?? '', limit: Number(limit ?? 0), lowerBetter: lowerBetter === 'true' })));
      const record = await save('site-esg', str(body, 'siteId'), { ...result },
        result.breaches.length ? 'pending' : 'done', [{ type: 'site', id: str(body, 'siteId') }]);
      return { ...result, record };
    }
    case 'asset-lifecycle': {
      const result = assetLifecycle({ id: str(body, 'assetId'), installedAt: str(body, 'installedAt'),
        warrantyMonths: num(body, 'warrantyMonths'), maintenanceEveryMonths: num(body, 'maintenanceEveryMonths') },
        new Date().toISOString());
      const record = await save('asset-lifecycle', str(body, 'assetId'), { ...result },
        result.inWarranty ? 'active' : 'pending',
        [{ type: 'asset', id: str(body, 'assetId') }, { type: 'site', id: str(body, 'siteId') }], result.nextMaintenance);
      return { ...result, record };
    }
    case 'contract-extraction': {
      const result = contractExtraction(lines(body, 'clauses').map(([kind, text, page, paragraph, confidence]) =>
        ({ kind: kind!, text: text ?? '', page: Number(page ?? 0), paragraph: paragraph ?? '', confidence: Number(confidence ?? 0) })),
        minConfidence);
      const record = await save('contract-extraction', str(body, 'contractId'),
        { ...result, interpretation: 'extracted clauses are proposals until human approval' },
        'awaiting-approval', [{ type: 'contract', id: str(body, 'contractId') }]);
      return { ...result, record };
    }
    case 'document-classification': {
      const result = documentClassification(
        { id: str(body, 'documentId'), title: optStr(body, 'title'), accessible: bool(body, 'accessible') },
        lines(body, 'proposals').map(([tag, linkType, linkId, confidence]) =>
          ({ tag: tag!, linkType: linkType ?? '', linkId: linkId ?? '', confidence: Number(confidence ?? 0) })),
        minConfidence);
      const record = await save('document-classification', str(body, 'documentId'), { ...result },
        result.decision === 'access-denied-no-retrieval' ? 'rejected' : 'awaiting-approval',
        [{ type: 'document', id: str(body, 'documentId') }]);
      return { ...result, record };
    }
    case 'record-timeline': {
      const result = recordTimeline(lines(body, 'events').map(([at, title, documentId, approved]) =>
        ({ at: at!, title: title ?? '', documentId: documentId ?? '', approved: approved === 'true' })));
      const record = await save('record-timeline', str(body, 'recordId'), { ...result },
        result.gaps.length ? 'pending' : 'done', [{ type: 'record', id: str(body, 'recordId') }]);
      return { ...result, record };
    }
    case 'field-photo': {
      const findingsText = optStr(body, 'findings');
      const result = fieldPhotoAnalysis({ id: str(body, 'photoId'), stage: str(body, 'stage'),
        element: str(body, 'element'), confidence: num(body, 'confidence'),
        findings: findingsText ? findingsText.split('\n').filter(Boolean).map((l) => {
          const [kind, x, y, confidence] = l.split('|').map((v) => v.trim());
          return { kind: kind!, x: Number(x ?? -1), y: Number(y ?? -1), confidence: Number(confidence ?? 0) };
        }) : [] }, minConfidence);
      const record = await save('field-photo', str(body, 'photoId'), { ...result },
        'awaiting-approval', [{ type: 'photo', id: str(body, 'photoId') }]);
      return { ...result, record };
    }
    case 'plc-change-impact': {
      const result = plcChangeImpact({ scope: str(body, 'scopeChange'), days: num(body, 'days'), cost: num(body, 'cost'),
        qualityRisk: num(body, 'qualityRisk'), gates: csv(body, 'gates'), milestones: csv(body, 'milestones'),
        wbs: csv(body, 'wbs'), contracts: csv(body, 'contracts') },
        { maxDays: settingNum(settings, 'changeMaxDays', 30), maxCost: settingNum(settings, 'changeMaxCost', 100000),
          maxQualityRisk: settingNum(settings, 'changeMaxQualityRisk', 70) }, bool(body, 'approved'));
      const record = await save('plc-change-impact', str(body, 'changeId'), { ...result },
        bool(body, 'approved') ? 'approved' : 'awaiting-approval',
        [{ type: 'change', id: str(body, 'changeId') },
         ...csv(body, 'contracts').map((id) => ({ type: 'contract', id }))]);
      return { ...result, record };
    }
    case 'gate-feasibility': {
      const result = gateFeasibilityReview(str(body, 'gate'), str(body, 'rationale'), optStr(body, 'previousRationale'),
        { benefit: num(body, 'benefit'), cost: num(body, 'cost'), risk: num(body, 'risk') });
      const record = await save('gate-feasibility', str(body, 'gate'), { ...result },
        result.decision === 'continue' ? 'approved' : 'pending', [{ type: 'gate', id: str(body, 'gate') }]);
      return { ...result, record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
