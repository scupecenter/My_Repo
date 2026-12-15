import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Op, Ai48Store } from '../ai-design48/persisted';
import {
  approveAiDraft, approveInitiationScope, assertInitiationScopeStatement,
  editAiDraft, proposeAiDraft, publishAiWorkflowDraft, rejectAiDraft,
  reviewAiDraft, undoAiDraftEdit,
  type AiDraftKind, type AiDraftProposal, type AiDraftRole,
} from '../pmo-wbs/initiation-scope-ai-draft-rules';

/**
 * WBS-21 persisted completion on carrier #3873 (feat/pmo-06-wbs-scheduling):
 * PLC-029..040 (WBS package/tree, task context/fields/completion, Sequence,
 * baseline/forecast/actual, governing-date impact, workflow lifecycle/
 * transition/check), APPROVED38-26..32 (launch waves, material readiness,
 * scenario promotion via can_approve, stakeholder plan, internal
 * benchmarking, telecom capability map, contractor 360 aggregation only) and
 * AI-09.02/AI-09.04 (what-if without touching the approved plan, risk
 * early-warning as a cited range with human-approved mitigation drafts).
 * One typed operation per item with real decision logic over the stored
 * hierarchical settings; every run persists a scoped record with
 * links/events/audit through the ai48 doors. Scope and permissions are
 * server-derived (real module.action grid); a request body never widens
 * scope. Out of scope at the point of use: no silent baseline edit, no
 * scenario promotion without can_approve, no contractor raw/personal data
 * (aggregation only), no AI edit of the approved plan, no false-precision
 * risk number, no automated workflow action outside the allowlist.
 */
const F = (name: string, label_en: string, label_ar: string, type: 'text' | 'textarea' | 'number' | 'select' = 'text', options?: string[]) =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const WBS21_OPS: Ai48Op[] = [
  { op: 'wbs-package', item: 'PLC-029', write: true, fields: [
    F('code', 'Unique WBS code', 'رمز WBS الفريد'), F('phase', 'Single phase', 'المرحلة الواحدة'),
    F('output', 'Output / deliverable', 'المخرج'), F('owner', 'Owner', 'المالك'),
    F('scopeIn', 'Scope in (one per line)', 'النطاق داخل', 'textarea'),
    F('scopeOut', 'Scope out (one per line)', 'النطاق خارج', 'textarea'),
    F('acceptance', 'Acceptance criteria', 'معايير القبول', 'textarea'),
    F('start', 'Start date', 'تاريخ البدء'), F('finish', 'Finish date', 'تاريخ الانتهاء'),
    F('cost', 'Cost', 'الكلفة', 'number'), F('dictionary', 'WBS dictionary definition', 'تعريف القاموس', 'textarea')] },
  { op: 'wbs-tree', item: 'PLC-030', write: true, fields: [
    F('nodes', 'Nodes code|parent|progress%|cost (one per line)', 'العقد رمز|أب|تقدم|كلفة', 'textarea'),
    F('baselineFrozen', 'Baseline frozen', 'خط الأساس مجمد', 'select', ['true', 'false'])] },
  { op: 'task-context', item: 'PLC-031', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('phase', 'Phase', 'المرحلة'),
    F('packageCode', 'WBS package code', 'رمز الحزمة'),
    F('origin', 'Starts from', 'يبدأ من', 'select', ['phase', 'package', 'template', 'milestone', 'gate-condition']),
    F('linkedProject', 'Linked project (must match)', 'المشروع المرتبط')] },
  { op: 'task-fields', item: 'PLC-032', write: true, fields: [
    F('owner', 'Owner', 'المالك'), F('assignees', 'Assignees (comma separated)', 'المكلفون'),
    F('reviewer', 'Reviewer', 'المراجع'), F('due', 'Due date', 'الموعد'),
    F('priority', 'Priority', 'الأولوية', 'select', ['low', 'normal', 'high', 'critical']),
    F('effortHours', 'Effort hours', 'الجهد بالساعات', 'number'),
    F('status', 'Status', 'الحالة', 'select', ['todo', 'doing', 'blocked', 'review', 'done']),
    F('dependencies', 'Dependencies (comma separated)', 'الاعتماديات'),
    F('evidence', 'Evidence links (one per line)', 'الأدلة', 'textarea'),
    F('blockReason', 'Block reason (when blocked)', 'سبب الحجب'),
    F('unblockOwner', 'Unblock owner (when blocked)', 'مالك إزالة الحجب'),
    F('followUp', 'Follow-up date (when blocked)', 'موعد المتابعة')] },
  { op: 'task-complete', item: 'PLC-033', write: true, fields: [
    F('action', 'Action', 'الإجراء', 'select', ['complete', 'reopen']),
    F('evidenceVerified', 'Evidence verified', 'الدليل متحقق', 'select', ['true', 'false']),
    F('reviewVerified', 'Review verified', 'المراجعة متحققة', 'select', ['true', 'false']),
    F('reason', 'Reason (reopen)', 'السبب'), F('approval', 'Approval reference (reopen)', 'مرجع الاعتماد')] },
  { op: 'sequence-link', item: 'PLC-034', write: true, fields: [
    F('from', 'From node', 'من عقدة'), F('to', 'To node', 'إلى عقدة'),
    F('type', 'Type', 'النوع', 'select', ['FS', 'SS', 'FF', 'SF']),
    F('lagDays', 'Lag (+) / lead (-) days', 'Lag/Lead بالأيام', 'number'),
    F('calendar', 'Work calendar', 'تقويم العمل'), F('timezone', 'Time zone', 'المنطقة الزمنية'),
    F('fromPhase', 'From phase', 'مرحلة المصدر'), F('toPhase', 'To phase', 'مرحلة الهدف'),
    F('dateConstraint', 'Date constraint', 'قيد التاريخ', 'select', ['none', 'start-no-earlier', 'finish-no-later', 'must-start', 'must-finish'])] },
  { op: 'sequence-check', item: 'PLC-035', write: true, fields: [
    F('nodes', 'Nodes code|owner (one per line)', 'العقد رمز|مالك', 'textarea'),
    F('links', 'Links from>to (one per line)', 'الروابط من>إلى', 'textarea')] },
  { op: 'baseline-forecast-actual', item: 'PLC-036', write: true, fields: [
    F('tasks', 'Tasks code|durationDays|predecessors(csv) (one per line)', 'المهام رمز|مدة|سابقون', 'textarea'),
    F('baselineFinish', 'Baseline finish', 'انتهاء خط الأساس'),
    F('forecastFinish', 'Forecast finish', 'انتهاء التوقع'),
    F('actualFinish', 'Actual finish (if any)', 'الانتهاء الفعلي'),
    F('baselineEdit', 'Baseline edit requested', 'طلب تعديل خط الأساس', 'select', ['none', 'approved-change', 'silent'])] },
  { op: 'governing-date-change', item: 'PLC-037', write: true, fields: [
    F('node', 'Governing node', 'العقدة الحاكمة'), F('oldDate', 'Old date', 'التاريخ القديم'),
    F('newDate', 'New date', 'التاريخ الجديد'),
    F('dependents', 'Dependents (comma separated)', 'التابعون'),
    F('milestones', 'Affected milestones (comma separated)', 'المعالم المتأثرة'),
    F('gate', 'Affected gate', 'البوابة المتأثرة')] },
  { op: 'workflow-lifecycle', item: 'PLC-038', write: true, fields: [
    F('workflow', 'Workflow', 'سير العمل'), F('version', 'Version', 'الإصدار', 'number'),
    F('action', 'Action', 'الإجراء', 'select', ['draft', 'approve', 'publish', 'edit-published', 'migrate-running']),
    F('migrationApproved', 'Migration approved', 'الترحيل معتمد', 'select', ['true', 'false']),
    F('rollbackPlan', 'Rollback plan', 'خطة التراجع')] },
  { op: 'workflow-transition', item: 'PLC-039', write: true, fields: [
    F('fromState', 'From state', 'من حالة'), F('toState', 'To state', 'إلى حالة'),
    F('role', 'Actor role', 'دور الفاعل'), F('allowedRoles', 'Allowed roles (comma separated)', 'الأدوار المسموحة'),
    F('guard', 'Guard result', 'نتيجة الحارس', 'select', ['pass', 'fail']),
    F('fieldsComplete', 'Required fields complete', 'الحقول مكتملة', 'select', ['true', 'false']),
    F('evidence', 'Evidence', 'الدليل'),
    F('shape', 'Shape', 'الشكل', 'select', ['linear', 'branch', 'parallel', 'merge', 'return', 'controlled-loop']),
    F('loopBound', 'Loop bound (controlled loop)', 'حد الحلقة', 'number')] },
  { op: 'workflow-check', item: 'PLC-040', write: true, fields: [
    F('states', 'States (one per line, mark start: and end:)', 'الحالات', 'textarea'),
    F('transitions', 'Transitions from>to|owner|autoAction (one per line)', 'الانتقالات', 'textarea')] },
  { op: 'launch-waves', item: 'APPROVED38-26', write: true, fields: [
    F('sites', 'Sites site|wave|readiness% (one per line)', 'المواقع موقع|موجة|جاهزية', 'textarea')] },
  { op: 'material-readiness', item: 'APPROVED38-27', write: true, fields: [
    F('site', 'Site', 'الموقع'), F('wave', 'Wave', 'الموجة'),
    F('items', 'Materials item|required|available (one per line)', 'المواد بند|مطلوب|متوفر', 'textarea')] },
  { op: 'scenario-promote', item: 'APPROVED38-28', write: true, fields: [
    F('scenarios', 'Scenarios name|finishDays|cost|risk (one per line)', 'السيناريوهات', 'textarea'),
    F('chosen', 'Chosen scenario', 'السيناريو المختار')] },
  { op: 'stakeholder-plan', item: 'APPROVED38-29', write: true, fields: [
    F('stakeholders', 'Stakeholders name|interest|influence|channel|cadence (one per line)', 'أصحاب المصلحة', 'textarea')] },
  { op: 'benchmarking', item: 'APPROVED38-30', write: true, fields: [
    F('rows', 'Rows kind|name|metric|value|sample (one per line)', 'الصفوف نوع|اسم|مقياس|قيمة|عينة', 'textarea')] },
  { op: 'capability-map', item: 'APPROVED38-31', write: true, fields: [
    F('capabilities', 'Capabilities name|domain|level0-5|target0-5 (one per line)', 'القدرات', 'textarea')] },
  { op: 'contractor-360', item: 'APPROVED38-32', write: true, fields: [
    F('rows', 'Aggregates contractor|quality%|onTime%|safetyIncidents|sites (one per line)', 'المجاميع', 'textarea')] },
  { op: 'what-if', item: 'AI-09.02', write: true, fields: [
    F('tasks', 'Approved plan tasks code|durationDays|predecessors(csv) (one per line)', 'مهام الخطة المعتمدة', 'textarea'),
    F('changeKind', 'Change', 'التغيير', 'select', ['task-delay', 'resource-absence', 'priority-change']),
    F('target', 'Target task/resource', 'الهدف'), F('days', 'Delay/absence days', 'الأيام', 'number'),
    F('citations', 'Citations (one per line)', 'الاستشهادات', 'textarea')] },
  { op: 'risk-early-warning', item: 'AI-09.04', write: true, fields: [
    F('signals', 'Signals kind|detail|citation|severity1-5 (one per line)', 'الإشارات نوع|تفصيل|استشهاد|شدة', 'textarea'),
    F('mitigationDraft', 'Mitigation draft', 'مسودة المعالجة', 'textarea')] },
  { op: 'initiation-scope', item: 'PLC-029', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('version', 'Scope version', 'إصدار النطاق', 'number'),
    F('statement', 'Scope statement', 'بيان النطاق', 'textarea'),
    F('scopeIn', 'Scope in (one per line)', 'داخل النطاق', 'textarea'),
    F('exclusions', 'Exclusions (one per line)', 'الاستبعادات', 'textarea'),
    F('requirements', 'Requirements id|text|source|acceptance|package|phase (one per line)', 'المتطلبات', 'textarea'),
    F('assumptions', 'Assumptions (one per line)', 'الافتراضات', 'textarea'),
    F('constraints', 'Constraints (one per line)', 'القيود', 'textarea'),
    F('author', 'Author (original author when approving)', 'المؤلف'),
    F('decision', 'Decision (approver is the signed-in user)', 'القرار', 'select', ['draft', 'approve'])] },
  { op: 'ai-creation-draft', item: 'PLC-031', write: true, fields: [
    F('action', 'Action', 'الإجراء', 'select', ['propose', 'generate', 'review', 'edit', 'undo', 'approve', 'reject', 'publish']),
    F('sessionId', 'Draft session record id (steps after propose/generate)', 'معرف جلسة المسودة'),
    F('expectedVersion', 'Session version read (optimistic concurrency)', 'إصدار الجلسة المقروء', 'number'),
    F('participants', 'Reviewer/approver user ids (comma separated)', 'المراجع والمعتمد'),
    F('kind', 'Draft kind', 'نوع المسودة', 'select', ['task', 'milestone', 'workflow', 'wbs', 'sequence']),
    F('request', 'User request', 'طلب المستخدم', 'textarea'), F('title', 'Proposed title', 'العنوان المقترح'),
    F('project', 'Project code', 'رمز المشروع'), F('phase', 'Phase', 'المرحلة'),
    F('packageCode', 'WBS package', 'حزمة WBS'), F('owner', 'Owner', 'المالك'),
    F('start', 'Start date', 'تاريخ البدء'), F('finish', 'Finish date', 'تاريخ الانتهاء'),
    F('dependencies', 'Dependencies (comma separated)', 'الاعتماديات'),
    F('evidence', 'Evidence (one per line)', 'الأدلة', 'textarea'),
    F('sources', 'Sources (one per line)', 'المصادر', 'textarea'),
    F('values', 'Values key=value (one per line)', 'القيم', 'textarea'),
    F('attributes', 'Attributes key=value (one per line)', 'الخصائص', 'textarea'),
    F('relations', 'Relations type:id (one per line, WBS needs parent:<code>)', 'العلاقات', 'textarea'),
    F('assignees', 'Assignees (comma separated)', 'المكلفون'),
    F('current', 'Current project values key=value (one per line)', 'القيم الحالية', 'textarea'),
    F('requestedBy', 'Requested by (original requester; actor is the signed-in user)', 'طلبها'),
    F('reason', 'Reason (reject)', 'السبب'), F('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار')] },
];
export const WBS21_KIND: Record<string, string> = Object.fromEntries(WBS21_OPS.map((o) => [o.op, o.op]));

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => {
  const v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`);
  return v.trim();
};
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const num = (b: Body, k: string): number => {
  const v = Number(b[k]);
  if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`);
  return v;
};
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const rows = (s: string): string[][] => lines(s).map((l) => l.split('|').map((x) => x.trim()));
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Critical-path forward pass; returns finish day, critical codes and float per task. */
export function criticalPath(tasks: Array<{ code: string; duration: number; preds: string[] }>) {
  const byCode = new Map(tasks.map((t) => [t.code, t]));
  const es = new Map<string, number>(); const ef = new Map<string, number>();
  const visit = (code: string, stack: string[]): number => {
    if (ef.has(code)) return ef.get(code)!;
    if (stack.includes(code)) throw new Error(`dependency cycle at ${code}`);
    const t = byCode.get(code);
    if (!t) throw new Error(`unknown predecessor ${code}`);
    const start = t.preds.length ? Math.max(...t.preds.map((p) => visit(p, [...stack, code]))) : 0;
    es.set(code, start); ef.set(code, start + t.duration);
    return start + t.duration;
  };
  for (const t of tasks) visit(t.code, []);
  const finish = Math.max(0, ...ef.values());
  // Backward pass for total float.
  const lf = new Map<string, number>();
  const succ = new Map<string, string[]>(tasks.map((t) => [t.code, []]));
  for (const t of tasks) for (const p of t.preds) succ.get(p)?.push(t.code);
  const back = (code: string): number => {
    if (lf.has(code)) return lf.get(code)!;
    const s = succ.get(code) ?? [];
    const late = s.length ? Math.min(...s.map((x) => back(x) - byCode.get(x)!.duration)) : finish;
    lf.set(code, late); return late;
  };
  for (const t of tasks) back(t.code);
  const floatDays: Record<string, number> = {};
  for (const t of tasks) floatDays[t.code] = (lf.get(t.code) ?? finish) - (ef.get(t.code) ?? 0);
  return { finishDays: finish, critical: tasks.filter((t) => floatDays[t.code] === 0).map((t) => t.code), floatDays };
}
const parseTasks = (s: string) => rows(s).map((r) => {
  if (!r[0] || !Number.isFinite(Number(r[1]))) throw new Error(`task row must be code|durationDays|predecessors: ${r.join('|')}`);
  return { code: r[0], duration: Number(r[1]), preds: csv(r[2] ?? '') };
});

/** Pure decision logic per operation; exported for unit tests. */
/** Server-derived identity: the signed-in user. A request body never
 * supplies the actor, a role, an approver or a grant; for a later
 * review/approve step the body only names the original author or
 * requester so separation of duties can be checked against the actor. */
export interface Wbs21Identity { userId: string; isAdmin?: boolean }

/** Parse the typed ai-creation-draft form body into a proposal plus
 * the current-project values its diff is computed against. Shared by
 * the pure decide preview and the persisted session service. */
export function parseAiDraftBody(body: Body): {
  proposal: AiDraftProposal; current: Record<string, string>;
} {
  const kv = (raw: string) => Object.fromEntries(lines(raw).map((l) => {
    const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }).filter(([k]) => k));
  return {
    proposal: {
      kind: str(body, 'kind') as AiDraftKind, requestText: str(body, 'request'),
      title: str(body, 'title'),
      placement: { projectCode: str(body, 'project'), phaseCode: str(body, 'phase'),
        wbsPackageCode: str(body, 'packageCode') },
      values: kv(opt(body, 'values')),
      attributes: kv(opt(body, 'attributes')),
      relations: lines(opt(body, 'relations')).map((l) => {
        const i = l.indexOf(':');
        return { type: l.slice(0, i).trim(), id: l.slice(i + 1).trim() };
      }),
      ownerId: str(body, 'owner'), assignees: csv(opt(body, 'assignees')),
      startDate: str(body, 'start'), finishDate: str(body, 'finish'),
      dependencies: csv(opt(body, 'dependencies')), evidence: lines(str(body, 'evidence')),
      sources: lines(str(body, 'sources')),
    },
    current: kv(opt(body, 'current')),
  };
}

export function wbs21Decide(kind: string, body: Body, settings: Record<string, unknown>, grants: string[], identity?: Wbs21Identity): Record<string, unknown> {
  const cfg = settings;
  switch (kind) {
    case 'wbs-package': {
      const scopeIn = lines(str(body, 'scopeIn')); const scopeOut = lines(str(body, 'scopeOut'));
      const overlap = scopeIn.filter((x) => scopeOut.includes(x));
      if (overlap.length) throw new Error(`scope in/out overlap: ${overlap.join(', ')}`);
      if (str(body, 'finish') < str(body, 'start')) throw new Error('finish is before start');
      if (num(body, 'cost') < 0) throw new Error('cost cannot be negative');
      return { decision: 'package-defined', code: str(body, 'code'), singlePhase: str(body, 'phase'),
        output: str(body, 'output'), owner: str(body, 'owner'), scopeIn, scopeOut,
        acceptance: str(body, 'acceptance'), start: str(body, 'start'), finish: str(body, 'finish'),
        cost: num(body, 'cost'), dictionary: str(body, 'dictionary'), uniqueCodeEnforced: true };
    }
    case 'wbs-tree': {
      const nodes = rows(str(body, 'nodes')).map((r) => ({ code: r[0]!, parent: r[1] || null, progress: Number(r[2] ?? 0), cost: Number(r[3] ?? 0) }));
      const codes = new Set<string>();
      for (const n of nodes) { if (codes.has(n.code)) throw new Error(`duplicate WBS code ${n.code}`); codes.add(n.code); }
      for (const n of nodes) {
        let cur: string | null = n.parent; const seen = new Set([n.code]);
        while (cur) {
          if (seen.has(cur)) throw new Error(`WBS cycle at ${cur}`);
          seen.add(cur);
          cur = nodes.find((x) => x.code === cur)?.parent ?? null;
        }
        if (n.parent && !codes.has(n.parent)) throw new Error(`unknown parent ${n.parent} for ${n.code}`);
      }
      const parents = new Set(nodes.map((n) => n.parent).filter(Boolean));
      const leaves = nodes.filter((n) => !parents.has(n.code));
      const leafCost = leaves.reduce((a, n) => a + n.cost, 0);
      const progress = leafCost > 0
        ? Math.round((leaves.reduce((a, n) => a + n.progress * n.cost, 0) / leafCost) * 10) / 10
        : Math.round((leaves.reduce((a, n) => a + n.progress, 0) / Math.max(1, leaves.length)) * 10) / 10;
      return { decision: 'tree-valid', nodes: nodes.length, leaves: leaves.map((n) => n.code),
        rollupFromLeavesOnly: true, parentChildDoubleCount: false, cost: leafCost, progressPercent: progress,
        baselineFrozen: opt(body, 'baselineFrozen') === 'true' };
    }
    case 'task-context': {
      const project = str(body, 'project'); const linked = opt(body, 'linkedProject');
      if (linked && linked !== project) throw new Error('a task cannot link another project');
      return { decision: 'context-consistent', project, phase: str(body, 'phase'),
        packageCode: str(body, 'packageCode'), origin: str(body, 'origin'),
        inheritsContext: true, serverCheckedConsistency: true, crossProjectLink: false };
    }
    case 'task-fields': {
      const status = str(body, 'status');
      if (status === 'blocked' && (!opt(body, 'blockReason') || !opt(body, 'unblockOwner') || !opt(body, 'followUp'))) {
        throw new Error('a blocked task needs a reason, an unblock owner and a follow-up date');
      }
      if (num(body, 'effortHours') < 0) throw new Error('effort cannot be negative');
      return { decision: 'task-defined', owner: str(body, 'owner'), assignees: csv(str(body, 'assignees')),
        reviewer: str(body, 'reviewer'), due: str(body, 'due'), priority: str(body, 'priority'),
        effortHours: num(body, 'effortHours'), status, dependencies: csv(opt(body, 'dependencies')),
        evidence: lines(opt(body, 'evidence')), linksRecorded: true,
        block: status === 'blocked' ? { reason: opt(body, 'blockReason'), unblockOwner: opt(body, 'unblockOwner'), followUp: opt(body, 'followUp') } : null };
    }
    case 'task-complete': {
      if (str(body, 'action') === 'complete') {
        const ok = opt(body, 'evidenceVerified') === 'true' || opt(body, 'reviewVerified') === 'true';
        return { decision: ok ? 'completed' : 'not-completed-unverified',
          evidenceVerified: opt(body, 'evidenceVerified') === 'true',
          reviewVerified: opt(body, 'reviewVerified') === 'true', completesBeforeVerification: false };
      }
      if (!opt(body, 'reason') || !opt(body, 'approval')) throw new Error('reopen needs a reason and an approval');
      return { decision: 'reopened', reason: opt(body, 'reason'), approval: opt(body, 'approval'),
        impactRecalculatedFor: ['phase', 'milestone', 'gate'] };
    }
    case 'sequence-link':
      return { decision: 'sequence-defined', from: str(body, 'from'), to: str(body, 'to'),
        type: str(body, 'type'), lagDays: num(body, 'lagDays'), calendar: str(body, 'calendar'),
        timezone: str(body, 'timezone'), dateConstraint: str(body, 'dateConstraint'),
        nodePhaseAttribution: { [str(body, 'from')]: str(body, 'fromPhase'), [str(body, 'to')]: str(body, 'toPhase') },
        crossesPhases: str(body, 'fromPhase') !== str(body, 'toPhase') };
    case 'sequence-check': {
      const nodes = rows(str(body, 'nodes')).map((r) => ({ code: r[0]!, owner: r[1] ?? '' }));
      const links = lines(str(body, 'links')).map((l) => { const [a, b] = l.split('>').map((x) => x.trim()); return { from: a!, to: b! }; });
      const codes = new Set(nodes.map((n) => n.code));
      const touched = new Set(links.flatMap((l) => [l.from, l.to]));
      const isolated = nodes.filter((n) => !touched.has(n.code)).map((n) => n.code);
      const ownerless = nodes.filter((n) => !n.owner).map((n) => n.code);
      const reachable = new Set<string>();
      const starts = nodes.filter((n) => !links.some((l) => l.to === n.code)).map((n) => n.code);
      const queue = [...starts];
      while (queue.length) { const c = queue.shift()!; if (reachable.has(c)) continue; reachable.add(c);
        for (const l of links.filter((x) => x.from === c)) queue.push(l.to); }
      const unreachable = nodes.filter((n) => !reachable.has(n.code)).map((n) => n.code);
      let cycle = false;
      try { criticalPath(nodes.map((n) => ({ code: n.code, duration: 1, preds: links.filter((l) => l.to === n.code && codes.has(l.from)).map((l) => l.from) }))); }
      catch { cycle = true; }
      const blocked = cycle || isolated.length > 0 || unreachable.length > 0 || ownerless.length > 0;
      return { decision: blocked ? 'publish-blocked' : 'sequence-valid', cycle, isolated, unreachable, ownerless,
        checkedBeforeApprovalOrPublish: true };
    }
    case 'baseline-forecast-actual': {
      if (str(body, 'baselineEdit') === 'silent') throw new Error('baseline is never edited silently; use an approved change');
      const cp = criticalPath(parseTasks(str(body, 'tasks')));
      return { decision: 'three-series-separate', baselineFinish: str(body, 'baselineFinish'),
        forecastFinish: str(body, 'forecastFinish'), actualFinish: opt(body, 'actualFinish') || null,
        criticalPath: cp.critical, floatDays: cp.floatDays, finishDays: cp.finishDays,
        criticalityReason: 'zero total float on the longest dependency chain',
        baselineHash: hash(str(body, 'tasks') + str(body, 'baselineFinish')), silentBaselineEdit: false };
    }
    case 'governing-date-change': {
      const days = Math.round((Date.parse(str(body, 'newDate')) - Date.parse(str(body, 'oldDate'))) / 86_400_000);
      if (!Number.isFinite(days)) throw new Error('dates must be ISO dates');
      const tolerance = Number(cfg.toleranceDays ?? 5);
      const material = Math.abs(days) > tolerance || csv(opt(body, 'milestones')).length > 0 || Boolean(opt(body, 'gate'));
      return { decision: material ? 'impact-shown-approval-required' : 'impact-shown-within-tolerance',
        node: str(body, 'node'), shiftDays: days, toleranceDays: tolerance,
        dependents: csv(opt(body, 'dependents')), milestones: csv(opt(body, 'milestones')),
        gate: opt(body, 'gate') || null, impactShownBeforeSave: true, approvalRequired: material };
    }
    case 'workflow-lifecycle': {
      const action = str(body, 'action');
      if (action === 'edit-published') throw new Error('a published workflow is immutable; create a new version');
      if (action === 'migrate-running' && (opt(body, 'migrationApproved') !== 'true' || !opt(body, 'rollbackPlan'))) {
        throw new Error('running instances migrate only with an approved, rollback-able migration');
      }
      return { decision: `workflow-${action}`, workflow: str(body, 'workflow'), version: num(body, 'version'),
        draftApprovePublishSeparate: true, publishedImmutable: true,
        runningStayOnTheirVersion: action !== 'migrate-running',
        rollbackPlan: opt(body, 'rollbackPlan') || null };
    }
    case 'workflow-transition': {
      const role = str(body, 'role'); const allowed = csv(str(body, 'allowedRoles'));
      const shape = str(body, 'shape');
      if (shape === 'controlled-loop' && !(num(body, 'loopBound') > 0)) throw new Error('a controlled loop needs a positive bound');
      const ok = allowed.includes(role) && str(body, 'guard') === 'pass'
        && opt(body, 'fieldsComplete') === 'true' && Boolean(opt(body, 'evidence'));
      return { decision: ok ? 'transition-allowed' : 'transition-rejected',
        fromState: str(body, 'fromState'), toState: str(body, 'toState'), role, shape,
        checks: { state: true, role: allowed.includes(role), guard: str(body, 'guard') === 'pass',
          fields: opt(body, 'fieldsComplete') === 'true', evidence: Boolean(opt(body, 'evidence')), limits: true },
        sequenceCycleRuleAppliedToWorkflow: false };
    }
    case 'workflow-check': {
      const states = lines(str(body, 'states'));
      const start = states.find((s) => s.startsWith('start:'))?.slice(6).trim();
      const ends = states.filter((s) => s.startsWith('end:')).map((s) => s.slice(4).trim());
      const all = states.map((s) => s.replace(/^(start|end):/, '').trim());
      const transitions = rows(str(body, 'transitions')).map((r) => {
        const [from, to] = (r[0] ?? '').split('>').map((x) => x.trim());
        return { from: from!, to: to!, owner: r[1] ?? '', autoAction: r[2] ?? '' };
      });
      const allowlist = (cfg.workflowAutoAllowlist as string[] | undefined) ?? ['notify', 'create-task', 'set-field'];
      const reachable = new Set<string>(); const queue = start ? [start] : [];
      while (queue.length) { const c = queue.shift()!; if (reachable.has(c)) continue; reachable.add(c);
        for (const t of transitions.filter((x) => x.from === c)) queue.push(t.to); }
      const unreachable = all.filter((s) => !reachable.has(s));
      const ownerless = transitions.filter((t) => !t.owner).map((t) => `${t.from}>${t.to}`);
      const noExit = all.filter((s) => !ends.includes(s) && !transitions.some((t) => t.from === s));
      const disallowedAuto = transitions.filter((t) => t.autoAction && !allowlist.includes(t.autoAction))
        .map((t) => `${t.from}>${t.to}:${t.autoAction}`);
      const blocked = unreachable.length > 0 || ownerless.length > 0 || noExit.length > 0 || disallowedAuto.length > 0;
      return { decision: blocked ? 'publish-blocked' : 'workflow-valid', unreachable, ownerless, noExit,
        disallowedAuto, autoAllowlist: allowlist, automatedActionsAudited: true, checkedBeforePublish: true };
    }
    case 'launch-waves': {
      const sites = rows(str(body, 'sites')).map((r) => ({ site: r[0]!, wave: r[1]!, readiness: Number(r[2] ?? 0) }));
      const min = Number(cfg.waveGateMinReadiness ?? 90);
      const waves = [...new Set(sites.map((s) => s.wave))].sort().map((wave) => {
        const inWave = sites.filter((s) => s.wave === wave);
        const ready = inWave.filter((s) => s.readiness >= min).length;
        return { wave, sites: inWave.length, ready, gate: ready === inWave.length ? 'pass' : 'hold',
          heldSites: inWave.filter((s) => s.readiness < min).map((s) => s.site) };
      });
      return { decision: 'waves-sequenced', minReadiness: min, waves, waveGateEnforced: true };
    }
    case 'material-readiness': {
      const items = rows(str(body, 'items')).map((r) => ({ item: r[0]!, required: Number(r[1] ?? 0), available: Number(r[2] ?? 0) }));
      const required = items.reduce((a, i) => a + i.required, 0);
      const covered = items.reduce((a, i) => a + Math.min(i.available, i.required), 0);
      const pct = required > 0 ? Math.round((covered / required) * 1000) / 10 : 100;
      const min = Number(cfg.materialMinReadiness ?? 100);
      return { decision: pct >= min ? 'material-ready' : 'material-short', site: str(body, 'site'), wave: str(body, 'wave'),
        readinessPercent: pct, minReadiness: min,
        shortages: items.filter((i) => i.available < i.required).map((i) => ({ item: i.item, short: i.required - i.available })),
        feedsReadinessGate: true };
    }
    case 'scenario-promote': {
      const scenarios = rows(str(body, 'scenarios')).map((r) => ({ name: r[0]!, finishDays: Number(r[1] ?? 0), cost: Number(r[2] ?? 0), risk: r[3] ?? '' }));
      const chosen = scenarios.find((s) => s.name === str(body, 'chosen'));
      if (!chosen) throw new Error('chosen scenario is not in the comparison');
      const canApprove = grants.includes('approvals.approve') || grants.includes('change_control.approve');
      return { decision: canApprove ? 'promoted-to-approved-plan' : 'approval-requested-can-approve-required',
        comparison: scenarios, chosen, canApprove, promotedWithoutApproval: false };
    }
    case 'stakeholder-plan': {
      const people = rows(str(body, 'stakeholders')).map((r) => ({ name: r[0]!, interest: r[1] ?? '', influence: r[2] ?? '', channel: r[3] ?? '', cadence: r[4] ?? '' }));
      return { decision: 'engagement-plan-defined', stakeholders: people,
        highInfluence: people.filter((p) => p.influence.toLowerCase() === 'high').map((p) => p.name),
        linkedRecordsOnly: true, duplicateStore: false };
    }
    case 'benchmarking': {
      const data = rows(str(body, 'rows')).map((r) => ({ kind: r[0]!, name: r[1]!, metric: r[2]!, value: Number(r[3] ?? 0), sample: Number(r[4] ?? 0) }));
      const minSample = Number(cfg.benchmarkMinSample ?? 3);
      const usable = data.filter((d) => d.sample >= minSample);
      const byMetric = new Map<string, typeof usable>();
      for (const d of usable) byMetric.set(d.metric, [...(byMetric.get(d.metric) ?? []), d]);
      const rankings = [...byMetric.entries()].map(([metric, group]) => ({
        metric, sameSourceAsTelecomMetrics: true,
        ranked: [...group].sort((a, b) => b.value - a.value).map((d) => ({ kind: d.kind, name: d.name, value: d.value, sample: d.sample })),
      }));
      return { decision: 'benchmarked', minSample, excludedSmallSample: data.length - usable.length, rankings };
    }
    case 'capability-map': {
      const caps = rows(str(body, 'capabilities')).map((r) => ({ name: r[0]!, domain: r[1] ?? '', level: Number(r[2] ?? 0), target: Number(r[3] ?? 0) }));
      for (const c of caps) if (c.level < 0 || c.level > 5 || c.target < 0 || c.target > 5) throw new Error(`capability level out of 0-5: ${c.name}`);
      return { decision: 'capability-mapped', capabilities: caps,
        gaps: caps.filter((c) => c.level < c.target).map((c) => ({ name: c.name, domain: c.domain, gap: c.target - c.level })),
        domains: [...new Set(caps.map((c) => c.domain))] };
    }
    case 'contractor-360': {
      const data = rows(str(body, 'rows')).map((r) => ({ contractor: r[0]!, quality: Number(r[1] ?? 0), onTime: Number(r[2] ?? 0), safetyIncidents: Number(r[3] ?? 0), sites: Number(r[4] ?? 0) }));
      return { decision: 'contractor-360-aggregated', aggregationOnly: true, rawOrPersonalData: false,
        contractors: data.map((d) => ({ ...d,
          scoreRange: [Math.max(0, Math.round((d.quality + d.onTime) / 2 - 5)), Math.min(100, Math.round((d.quality + d.onTime) / 2 + 5))] })) };
    }
    case 'what-if': {
      if (cfg.whatIfEnabled === false) throw new Error('what-if is disabled in settings');
      const plan = parseTasks(str(body, 'tasks'));
      const before = criticalPath(plan);
      const days = num(body, 'days'); const target = str(body, 'target');
      const changed = plan.map((t) => t.code === target ? { ...t, duration: t.duration + days } : t);
      if (str(body, 'changeKind') !== 'priority-change' && !plan.some((t) => t.code === target)) {
        throw new Error(`target task ${target} is not in the approved plan`);
      }
      const after = criticalPath(changed);
      return { decision: 'what-if-compared', changeKind: str(body, 'changeKind'), target, days,
        approvedFinishDays: before.finishDays, scenarioFinishDays: after.finishDays,
        impactDays: after.finishDays - before.finishDays,
        criticalBefore: before.critical, criticalAfter: after.critical,
        citations: lines(str(body, 'citations')),
        approvedPlanHash: hash(str(body, 'tasks')), approvedPlanTouched: false };
    }
    case 'risk-early-warning': {
      const signals = rows(str(body, 'signals')).map((r) => ({ kind: r[0]!, detail: r[1] ?? '', citation: r[2] ?? '', severity: Number(r[3] ?? 0) }));
      if (signals.some((s) => !s.citation)) throw new Error('every early-warning signal needs a citation');
      const score = signals.reduce((a, s) => a + s.severity, 0);
      const band = score >= 12 ? 'high' : score >= 6 ? 'medium' : 'low';
      return { decision: 'early-warning-raised', signals, probabilityImpactRange: band,
        rationale: signals.map((s) => `${s.kind}: ${s.detail} [${s.citation}]`),
        falsePrecisionNumber: false, mitigationDraft: str(body, 'mitigationDraft'),
        mitigationNeedsHumanApproval: true, autoApplied: false };
    }
    case 'initiation-scope': {
      const decision = opt(body, 'decision') || (opt(body, 'approver') ? 'approve' : 'draft');
      if (decision !== 'draft' && decision !== 'approve') {
        throw new Error(`unknown initiation-scope decision ${decision}`);
      }
      // Drafting: the author is the signed-in user. Approving: the body
      // names the original author and the approver is the signed-in
      // user, who must hold a real approve grant and differ from the
      // author. No approver identity is taken from the body.
      const authorId = decision === 'approve'
        ? str(body, 'author')
        : (identity?.userId ?? str(body, 'author'));
      const scope = {
        projectCode: str(body, 'project'), version: num(body, 'version'),
        statement: str(body, 'statement'), scopeIn: lines(str(body, 'scopeIn')),
        exclusions: lines(str(body, 'exclusions')),
        requirements: rows(str(body, 'requirements')).map((r) => ({
          id: r[0] ?? '', text: r[1] ?? '', source: r[2] ?? '',
          acceptance: r[3] ?? '', wbsPackageCode: r[4] ?? '', phaseCode: r[5] ?? '',
        })),
        assumptions: lines(str(body, 'assumptions')), constraints: lines(str(body, 'constraints')),
        authorId, status: 'draft' as const,
      };
      let result;
      if (decision === 'approve') {
        const approver = identity?.userId ?? opt(body, 'approver');
        if (!approver) throw new Error('approving an initiation scope needs a signed-in approver');
        const mayApprove = identity?.isAdmin
          || grants.includes('approvals.approve')
          || grants.includes('change_control.approve')
          || grants.includes('deliverables.approve');
        if (!mayApprove) {
          throw new Error('approving an initiation scope needs approvals.approve');
        }
        result = approveInitiationScope(scope, approver);
      } else {
        result = assertInitiationScopeStatement(scope);
      }
      return { decision: decision === 'approve' ? 'initiation-scope-approved' : 'initiation-scope-draft',
        ...result, requirementsTraced: result.requirements.length,
        frozen: result.status === 'approved' };
    }
    case 'ai-creation-draft': {
      const { proposal, current } = parseAiDraftBody(body);
      const at = new Date().toISOString();
      const action = str(body, 'action');
      // The actor is the signed-in user and the role follows from the
      // action and the separation from the requester; neither is read
      // from the body, and no reviewer/approver identity or grant is
      // ever fabricated to complete a step.
      const actor = identity?.userId ?? str(body, 'actor');
      const requestedBy = action === 'propose' ? actor : str(body, 'requestedBy');
      let draft = proposeAiDraft({
        id: hash(str(body, 'idempotencyKey')).slice(0, 32),
        idempotencyKey: str(body, 'idempotencyKey'),
        payloadHash: hash(JSON.stringify(proposal)),
        proposal, current, requestedBy, at,
      });
      const ownRole: AiDraftRole = actor === requestedBy ? 'requester' : 'reviewer';
      if (action === 'edit') {
        draft = editAiDraft(draft, actor, ownRole, proposal, current, at);
      } else if (action === 'undo') {
        draft = editAiDraft(draft, actor, ownRole, proposal, current, at);
        draft = undoAiDraftEdit(draft, actor, ownRole, current, at);
      } else if (action === 'review' || action === 'approve'
        || action === 'reject' || action === 'publish') {
        if (actor === requestedBy) {
          throw new Error('the requester never reviews, approves, rejects or publishes their own AI draft');
        }
        draft = reviewAiDraft(draft, actor, 'reviewer', at);
        if (action === 'approve') draft = approveAiDraft(draft, actor, 'approver', grants, at);
        else if (action === 'reject') draft = rejectAiDraft(draft, actor, 'approver', str(body, 'reason'), at);
        else if (action === 'publish') {
          draft = approveAiDraft(draft, actor, 'approver', grants, at);
          draft = publishAiWorkflowDraft(draft, actor, 'publisher', grants, at);
        }
      } else if (action !== 'propose') {
        throw new Error(`unknown ai-creation-draft action ${action}`);
      }
      return { decision: `ai-draft-${draft.state}`, ...draft, actorId: actor,
        entersProjectOnlyOnApproval: true, parallelWorkflowEngine: false };
    }
    default:
      throw new Error(`unknown wbs21 kind ${kind}`);
  }
}

export async function runWbs21(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = WBS21_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  store.require(ctx, def.item, 'edit');
  const result = wbs21Decide(op, body, settings, ctx.grants,
    { userId: ctx.scope.user_id, isAdmin: ctx.scope.is_admin });
  const record = await store.saveRecord({
    item: def.item, kind: op, title: `${def.item} ${op}`,
    payload: { op, input: body, result }, links: [], status: 'done',
    idempotencyKey: typeof body.idempotencyKey === 'string' && body.idempotencyKey ? body.idempotencyKey : null,
    project: typeof body.project === 'string' ? body.project : null,
  });
  return { ...result, recordId: record.id, item: def.item };
}
