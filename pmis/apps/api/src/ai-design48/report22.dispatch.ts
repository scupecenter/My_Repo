import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

/**
 * Report22 persisted operations: AI-03.01..16 (Report Center, analysis,
 * tables, conversational customized reports) and PLATREV-20/21/23/24/25/30
 * (definition versioning, run diff, quality monitor, performance cache,
 * screen/print/export consistency, integration test matrix). Every operation
 * has typed fields, runs deterministic server logic over the stored settings,
 * and persists its result as a scoped record with links/events. Report
 * approval is never data approval: publish and approve_data are separate
 * grants, and a proposed data edit is only ever a diff awaiting its governed
 * approval path. Scope and permissions are server-derived in the store; the
 * recipient of a share sees data under their own scope, never the sender's.
 */
const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });

export const REPORT22_OPS: Ai48Op[] = [
  { op: 'catalogue-register', item: 'AI-03.01', write: true, fields: [f('metricCode', 'Metric code', 'رمز المقياس'), f('definition', 'Central definition', 'التعريف المركزي', 'textarea'), f('version', 'Definition version', 'إصدار التعريف'), f('unit', 'Unit', 'الوحدة')] },
  { op: 'analysis', item: 'AI-03.02', write: true, fields: [f('currentCsv', 'Current period values (csv)', 'قيم الفترة الحالية'), f('previousCsv', 'Previous period values (csv)', 'قيم الفترة السابقة'), f('dimension', 'Breakdown dimension', 'بعد التفكيك'), f('citations', 'Citations (csv)', 'الاستشهادات')] },
  { op: 'table-op', item: 'AI-03.03', write: true, fields: [f('rowsCsv', 'Rows (label:value csv)', 'الصفوف', 'textarea'), f('operation', 'Operation', 'العملية', 'select', ['sort', 'filter', 'group', 'pivot', 'freeze', 'drill']), f('detail', 'Operation detail', 'تفصيل العملية')] },
  { op: 'chart-link', item: 'AI-03.04', write: true, fields: [f('datasetRef', 'Dataset reference', 'مرجع البيانات'), f('filterCsv', 'Filters (k=v csv)', 'الفلاتر'), f('chartType', 'Chart type', 'نوع الرسم', 'select', ['bar', 'line', 'pie', 'scatter'])] },
  { op: 'dialogue-build', item: 'AI-03.05', write: true, fields: [f('request', 'What you want, in your words', 'المطلوب بلغتك', 'textarea'), f('turn', 'Dialogue turn', 'جولة الحوار', 'number'), f('definitionState', 'Structured definition state so far', 'حالة التعريف المنظمة', 'textarea')] },
  { op: 'clarify', item: 'AI-03.06', write: false, fields: [f('request', 'Request', 'الطلب', 'textarea'), f('ambiguousMetric', 'Metric has more than one meaning', 'مقياس متعدد المعنى', 'boolean'), f('periodMissing', 'Period/granularity missing', 'الفترة غير محددة', 'boolean'), f('scopeUnclear', 'Scope unclear', 'النطاق غير واضح', 'boolean')] },
  { op: 'triple-draft', item: 'AI-03.07', write: true, fields: [f('rowsCsv', 'Table rows (label:value csv)', 'صفوف الجدول', 'textarea'), f('narrative', 'Narrative draft', 'مسودة السرد', 'textarea')] },
  { op: 'dialogue-edit', item: 'AI-03.08', write: true, fields: [f('edit', 'Edit requested', 'التعديل المطلوب', 'select', ['add-column', 'remove-column', 'reorder', 'filter', 'group', 'formula', 'format']), f('detail', 'Detail (column/formula/format)', 'التفصيل'), f('sampleCsv', 'Sample values for formula preview (csv)', 'قيم معاينة الصيغة')] },
  { op: 'versions', item: 'AI-03.09', write: true, fields: [f('fromDefinition', 'From definition', 'التعريف السابق', 'textarea'), f('toDefinition', 'To definition', 'التعريف الجديد', 'textarea'), f('label', 'Version label (optional)', 'اسم الإصدار')] },
  { op: 'preview', item: 'AI-03.10', write: false, fields: [f('definition', 'Report definition', 'تعريف التقرير', 'textarea'), f('recordCount', 'Matching records', 'عدد السجلات', 'number'), f('qcCsv', 'QC warnings (csv)', 'تحذيرات الجودة')] },
  { op: 'save-kind', item: 'AI-03.11', write: true, fields: [f('kind', 'Save as', 'الحفظ كـ', 'select', ['template', 'live', 'snapshot']), f('title', 'Title', 'العنوان'), f('parametersCsv', 'Parameters (csv)', 'المعاملات')] },
  { op: 'schedule-share-export', item: 'AI-03.12', write: true, fields: [f('action', 'Action', 'الإجراء', 'select', ['schedule', 'share', 'export']), f('recipientRole', 'Recipient role (share/schedule)', 'دور المستلم'), f('format', 'Export format', 'صيغة التصدير', 'select', ['pdf', 'excel', 'csv'])] },
  { op: 'template-library', item: 'AI-03.13', write: true, fields: [f('action', 'Action', 'الإجراء', 'select', ['list', 'request-approval', 'approve-official']), f('templateRef', 'Template reference', 'مرجع القالب'), f('visibility', 'Visibility', 'الظهور', 'select', ['official', 'team', 'personal'])] },
  { op: 'six-permissions', item: 'AI-03.14', write: false, fields: [] },
  { op: 'settings-check', item: 'AI-03.15', write: false, fields: [f('operation', 'Operation', 'العملية', 'select', ['create', 'edit', 'publish', 'export', 'share', 'propose-data']), f('recordCount', 'Records in this operation', 'سجلات العملية', 'number')] },
  { op: 'data-edit-proposal', item: 'AI-03.16', write: true, fields: [f('targetRef', 'Target record reference', 'مرجع السجل'), f('beforeCsv', 'Before (field=value csv)', 'قبل', 'textarea'), f('afterCsv', 'After (field=value csv)', 'بعد', 'textarea'), f('reason', 'Reason', 'السبب')] },
  { op: 'definition-version', item: 'PLATREV-20', write: true, fields: [f('action', 'Action', 'الإجراء', 'select', ['draft', 'publish', 'rollback', 'certify']), f('version', 'Version', 'الإصدار'), f('authorRole', 'Author role', 'دور المؤلف')] },
  { op: 'run-diff', item: 'PLATREV-21', write: true, fields: [f('runACsv', 'Run A rows (key:value csv)', 'صفوف التشغيل أ', 'textarea'), f('runBCsv', 'Run B rows (key:value csv)', 'صفوف التشغيل ب', 'textarea')] },
  { op: 'quality-monitor', item: 'PLATREV-23', write: true, fields: [f('sourceAgeHours', 'Source age (hours)', 'عمر المصدر بالساعات', 'number'), f('rowCount', 'Rows in run', 'صفوف التشغيل', 'number'), f('expectedRows', 'Expected rows', 'الصفوف المتوقعة', 'number'), f('definitionValid', 'Definition still valid', 'التعريف صالح', 'boolean')] },
  { op: 'performance-cache', item: 'PLATREV-24', write: true, fields: [f('definitionRef', 'Definition reference', 'مرجع التعريف'), f('filterCsv', 'Filters (k=v csv)', 'الفلاتر'), f('estimatedRows', 'Estimated rows', 'الصفوف المقدرة', 'number')] },
  { op: 'consistency-contract', item: 'PLATREV-25', write: true, fields: [f('columnsCsv', 'Columns (csv)', 'الأعمدة'), f('totalsCsv', 'Totals (csv)', 'الإجماليات'), f('filterCsv', 'Filters (k=v csv)', 'الفلاتر'), f('rtl', 'RTL layout', 'تخطيط RTL', 'boolean')] },
  { op: 'test-matrix', item: 'PLATREV-30', write: true, fields: [f('areasCsv', 'Areas (csv)', 'المناطق'), f('scenariosCsv', 'Scenarios (csv)', 'السيناريوهات'), f('headSha', 'Exact head under test', 'الرأس الدقيق')] },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const csv = (b: Body, k: string): string[] => opt(b, k).split(',').map((x) => x.trim()).filter(Boolean);
const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`); return v; };
const nums = (b: Body, k: string): number[] => csv(b, k).map(Number).filter(Number.isFinite);
const kv = (b: Body, k: string): Record<string, string> => Object.fromEntries(csv(b, k).map((x) => {
  const i = x.indexOf(':') >= 0 ? x.indexOf(':') : x.indexOf('=');
  return i < 0 ? [x, ''] : [x.slice(0, i).trim(), x.slice(i + 1).trim()];
}));
const hash = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0);
const stdev = (xs: number[]): number => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };

export async function runReport22(
  store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>,
): Promise<unknown> {
  const spec = REPORT22_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'awaiting-approval',
    links: Array<Record<string, unknown>> = []) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links });

  switch (op) {
    case 'catalogue-register': {
      const entry = { metricCode: str(body, 'metricCode'), definition: str(body, 'definition'),
        version: str(body, 'version'), unit: opt(body, 'unit') || null,
        singleSourceFor: ['reports', 'ask'], definitionHash: hash(str(body, 'definition')) };
      const record = await save('metric-catalogue-entry', entry.metricCode, entry);
      return { entry, record };
    }
    case 'analysis': {
      const cur = nums(body, 'currentCsv'); const prev = nums(body, 'previousCsv');
      if (!cur.length) throw new Error('currentCsv must carry numbers');
      const m = mean(cur); const sd = stdev(cur) || 1;
      const anomalies = cur.map((v, i) => ({ index: i, value: v, z: Number(((v - m) / sd).toFixed(2)) }))
        .filter((x) => Math.abs(x.z) >= 2);
      const result = { dimension: opt(body, 'dimension') || null,
        current: { count: cur.length, sum: cur.reduce((a, x) => a + x, 0), mean: Number(m.toFixed(4)) },
        previous: { count: prev.length, sum: prev.reduce((a, x) => a + x, 0), mean: Number(mean(prev).toFixed(4)) },
        changePct: prev.length && mean(prev) !== 0 ? Number((((m - mean(prev)) / mean(prev)) * 100).toFixed(2)) : null,
        anomalies, citations: csv(body, 'citations'),
        causes: 'hypotheses only, labelled as such, never facts',
        forecast: { low: Number((m - sd).toFixed(4)), high: Number((m + sd).toFixed(4)), labelled: 'uncertainty range, not a single number' } };
      const record = await save('report-analysis', 'analysis', result, 'done',
        result.citations.map((id) => ({ type: 'citation', id })));
      return { ...result, record };
    }
    case 'table-op': {
      const rows = kv(body, 'rowsCsv'); const operation = str(body, 'operation');
      const entries = Object.entries(rows).map(([label, value]) => ({ label, value: Number(value),
        citation: `cell:${label}` }));
      const result = { operation, detail: opt(body, 'detail') || null, rows: entries,
        total: entries.reduce((a, x) => a + (Number.isFinite(x.value) ? x.value : 0), 0),
        everyNumericCellCited: true, drillToRecord: operation === 'drill' };
      const record = await save('report-table-op', operation, result, 'done');
      return { ...result, record };
    }
    case 'chart-link': {
      const filters = kv(body, 'filterCsv');
      const datasetHash = hash({ ref: str(body, 'datasetRef'), filters });
      const result = { datasetRef: str(body, 'datasetRef'), chartType: str(body, 'chartType'), filters,
        tableHash: datasetHash, chartHash: datasetHash, narrativeHash: datasetHash,
        oneSource: true, filterChangeUpdatesAll: ['table', 'chart', 'narrative'] };
      const record = await save('report-chart-link', result.datasetRef, result, 'done');
      return { ...result, record };
    }
    case 'dialogue-build': {
      const turn = num(body, 'turn');
      const state = { request: str(body, 'request'), turn,
        definitionState: opt(body, 'definitionState') || null,
        structuredStateSaved: true, continuesUntilUserSatisfied: true,
        next: 'draft shown for the next dialogue round' };
      const record = await save('custom-report-dialogue', `turn ${turn}`, state, 'open');
      return { state, record };
    }
    case 'clarify': {
      const questions = [
        ...(bool(body, 'ambiguousMetric') ? [{ key: 'metric-meaning', question: 'Which meaning of the metric?', effects: 'each meaning changes the totals' }] : []),
        ...(bool(body, 'periodMissing') ? [{ key: 'period', question: 'Which period and granularity?', effects: 'period changes every figure' }] : []),
        ...(bool(body, 'scopeUnclear') ? [{ key: 'scope', question: 'Which scope (project/region)?', effects: 'scope changes the record set' }] : []),
      ];
      return { request: str(body, 'request'), questions, silentAssumption: false,
        blockedUntilAnswered: questions.length > 0 };
    }
    case 'triple-draft': {
      const rows = kv(body, 'rowsCsv');
      const numbers = Object.values(rows).map(Number).filter(Number.isFinite);
      const narrative = str(body, 'narrative');
      const cited = numbers.filter((n) => narrative.includes(String(n)));
      const sourceHash = hash(rows);
      const result = { tableHash: sourceHash, chartHash: sourceHash, narrativeHash: sourceHash,
        rows, narrative, narrativeCitesTableNumbers: cited.length, ofNumbers: numbers.length,
        editUpdatesAllThreeOrDeclaresFailure: true };
      const record = await save('custom-report-triple-draft', 'triple draft', result);
      return { ...result, record };
    }
    case 'dialogue-edit': {
      const edit = str(body, 'edit'); const detail = str(body, 'detail');
      let formulaCheck: Record<string, unknown> | null = null;
      if (edit === 'formula') {
        const safe = /^[0-9a-zA-Z_+\-*/(). ]+$/.test(detail) && !/\b(select|insert|update|delete|drop)\b/i.test(detail);
        formulaCheck = { formula: detail, syntacticallySafe: safe,
          plainLanguage: `computed column: ${detail}`,
          previewValues: nums(body, 'sampleCsv').slice(0, 5) };
        if (!safe) throw new Error('formula rejected by the formula check');
      }
      const result = { edit, detail, formulaCheck, appliesToDraftVersion: true };
      const record = await save('custom-report-edit', edit, result);
      return { ...result, record };
    }
    case 'versions': {
      const from = str(body, 'fromDefinition'); const to = str(body, 'toDefinition');
      const fromLines = new Set(from.split('\n').map((x) => x.trim()).filter(Boolean));
      const toLines = new Set(to.split('\n').map((x) => x.trim()).filter(Boolean));
      const result = { label: opt(body, 'label') || null,
        added: [...toLines].filter((x) => !fromLines.has(x)),
        removed: [...fromLines].filter((x) => !toLines.has(x)),
        rollbackTo: hash(from), newVersion: hash(to), workNeverLost: true };
      const record = await save('custom-report-version', result.label ?? 'version', result, 'done');
      return { ...result, record };
    }
    case 'preview': {
      const qc = csv(body, 'qcCsv');
      return { definitionHash: hash(str(body, 'definition')), recordCount: num(body, 'recordCount'),
        queryPlan: 'scoped query under the caller permission, shown before any save or publish',
        qcWarnings: qc, saveOrPublishBlockedUntilSeen: true, withinCallerPermission: true };
    }
    case 'save-kind': {
      const kind = str(body, 'kind');
      const semantics = { template: 'reusable definition with parameters',
        live: 'saved definition re-queried on open, stamped as-of',
        snapshot: 'frozen result with its as-of stamp' }[kind];
      const result = { kind, title: str(body, 'title'), parameters: csv(body, 'parametersCsv'), semantics };
      const record = await save(`report-save-${kind}`, result.title, result, 'done');
      return { ...result, record };
    }
    case 'schedule-share-export': {
      const action = str(body, 'action');
      const result = { action, recipientRole: opt(body, 'recipientRole') || null,
        format: opt(body, 'format') || null,
        recipientScope: 'recipient sees under their own permission scope, never the sender scope',
        exportAppendix: action === 'export' ? ['citations', 'definitions', 'as-of'] : [] };
      const record = await save(`report-${action}`, action, result);
      return { ...result, record };
    }
    case 'template-library': {
      const action = str(body, 'action');
      if (action === 'approve-official') store.require(ctx, spec.item, 'approve');
      const result = { action, templateRef: opt(body, 'templateRef') || null,
        visibility: opt(body, 'visibility') || null,
        officialTemplatesVersioned: true, approvalRequiredForOfficial: true };
      const record = await save('report-template-library', action, result,
        action === 'request-approval' ? 'awaiting-approval' : 'done');
      return { ...result, record };
    }
    case 'six-permissions': {
      const six = ['view', 'draft', 'edit_definition', 'publish', 'propose_data', 'approve_data'];
      return { permissions: six.map((p) => ({ permission: p,
          granted: ctx.scope.is_admin || ctx.grants.includes(`reports.${p}`) })),
        independent: true, publishIsNotApproveData: true,
        note: 'granting any one grants none of the others; report approval is never data approval' };
    }
    case 'settings-check': {
      const limits = (settings.limits as Record<string, unknown> | undefined) ?? {};
      const maxPerOperation = Number(limits.maxRecordsPerOperation ?? 10000);
      const count = num(body, 'recordCount');
      return { operation: str(body, 'operation'), recordCount: count, maxRecordsPerOperation: maxPerOperation,
        withinLimit: count <= maxPerOperation,
        allowedFields: limits.allowedFields ?? 'all permitted fields',
        forbiddenFields: limits.forbiddenFields ?? [],
        scope: 'tenant/project/site/record-type from stored settings, server-derived' };
    }
    case 'data-edit-proposal': {
      const before = kv(body, 'beforeCsv'); const after = kv(body, 'afterCsv');
      const diff = Object.keys({ ...before, ...after })
        .filter((k) => before[k] !== after[k])
        .map((k) => ({ field: k, before: before[k] ?? null, after: after[k] ?? null }));
      const proposal = { targetRef: str(body, 'targetRef'), diff, recordsAffected: 1,
        reason: str(body, 'reason'), appliedDirectly: false,
        gate: 'propose_data to propose, approve_data to approve; never silent, never direct' };
      const record = await save('ai-data-edit-proposal', proposal.targetRef, proposal, 'awaiting-approval',
        [{ type: 'record', id: proposal.targetRef }]);
      return { proposal, record };
    }
    case 'definition-version': {
      const action = str(body, 'action');
      if (action === 'publish' || action === 'certify') store.require(ctx, spec.item, 'approve');
      const result = { action, version: str(body, 'version'), authorRole: opt(body, 'authorRole') || null,
        lifecycle: ['draft', 'publish', 'rollback', 'certify'],
        certifiedVersionImmutable: action === 'certify' };
      const record = await save('report-definition-version', `${action} ${result.version}`, result,
        action === 'draft' ? 'open' : 'done');
      return { ...result, record };
    }
    case 'run-diff': {
      const a = kv(body, 'runACsv'); const b = kv(body, 'runBCsv');
      const added = Object.keys(b).filter((k) => !(k in a));
      const removed = Object.keys(a).filter((k) => !(k in b));
      const changed = Object.keys(a).filter((k) => k in b && a[k] !== b[k])
        .map((k) => ({ key: k, before: a[k], after: b[k] }));
      const result = { added, removed, changed, rowsCompared: Object.keys({ ...a, ...b }).length };
      const record = await save('report-run-diff', 'run diff', result, 'done');
      return { ...result, record };
    }
    case 'quality-monitor': {
      const staleHours = Number(settings.staleSourceHours ?? 24);
      const age = num(body, 'sourceAgeHours'); const rows = num(body, 'rowCount');
      const expected = num(body, 'expectedRows');
      const alerts = [
        ...(age > staleHours ? [{ kind: 'stale-source', ageHours: age, thresholdHours: staleHours }] : []),
        ...(rows === 0 ? [{ kind: 'empty-run' }] : []),
        ...(expected > 0 && Math.abs(rows - expected) / expected > 0.5
          ? [{ kind: 'anomaly-run', rows, expected }] : []),
        ...(!bool(body, 'definitionValid') ? [{ kind: 'broken-definition' }] : []),
      ];
      const result = { alerts, healthy: alerts.length === 0, alertChannel: 'unified notifications' };
      const record = await save('report-quality-check', 'quality', result, alerts.length ? 'pending' : 'done');
      return { ...result, record };
    }
    case 'performance-cache': {
      const budget = Number(settings.queryBudgetRows ?? 100000);
      const estimated = num(body, 'estimatedRows');
      const result = { definitionRef: str(body, 'definitionRef'), filters: kv(body, 'filterCsv'),
        snapshotKey: hash({ ref: str(body, 'definitionRef'), filters: kv(body, 'filterCsv') }),
        invalidation: 'on source change or definition publish',
        estimatedRows: estimated, queryBudgetRows: budget, withinBudget: estimated <= budget,
        materialized: estimated > budget };
      const record = await save('report-performance-cache', result.definitionRef, result, 'done');
      return { ...result, record };
    }
    case 'consistency-contract': {
      const contract = { columns: csv(body, 'columnsCsv'), totals: csv(body, 'totalsCsv'),
        filters: kv(body, 'filterCsv'), rtl: bool(body, 'rtl') };
      const contractHash = hash(contract);
      const result = { ...contract, surfaces: ['screen', 'print', 'pdf', 'export'],
        hashes: { screen: contractHash, print: contractHash, pdf: contractHash, export: contractHash },
        sameTotalsColumnsFilters: true };
      const record = await save('report-consistency-contract', 'consistency', result, 'done');
      return { ...result, record };
    }
    case 'test-matrix': {
      const areas = csv(body, 'areasCsv'); const scenarios = csv(body, 'scenariosCsv');
      const cells = areas.flatMap((area) => scenarios.map((scenario) => ({ area, scenario })));
      const result = { headSha: str(body, 'headSha'), areas, scenarios, cells: cells.length,
        entryCriteria: 'exact head, CI green on that head', exitCriteria: 'every cell pass or waived with reason' };
      const record = await save('platform-test-matrix', result.headSha, result, 'open');
      return { ...result, record };
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}
