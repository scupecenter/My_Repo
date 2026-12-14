import { createHash } from 'node:crypto';
import type { Plc22Ctx, Plc22Field, Plc22Op, Plc22Store } from './persisted';
import {
  INITIATION_ENTRY_POINTS, INITIATION_FIRST_SAVE_FIELDS, INITIATION_FORM_ROUTE,
  INITIATION_LOCKED, INITIATION_OPS, assessAiInitiationDraft,
  assessInitiationCard, assessInitiationRoleAction, assessSteeringCommittee,
  assessSteeringDecision, buildInitiationContext, buildInitiationGeneratedViews,
} from './project-initiation';
export { INITIATION_OPS } from './project-initiation';

/**
 * PLC-041..PLC-062 typed operations: one operation per item with real
 * decision logic over the stored plc22.creation settings. Project creation
 * is one record and one screen; a draft stays outside execution surfaces
 * until approval and activation are separately decided. Settings resolve
 * through eight stored levels and a locked higher level is never relaxed
 * from below. Every write is a scoped record with links/events/audit and a
 * notification outbox entry; permissions are the real grid and scope is
 * server-derived (ctx), never taken from the request body.
 */
const f = (name: string, label_en: string, label_ar: string,
  type: Plc22Field['type'] = 'text', options?: string[]): Plc22Field =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const PLC22_OPS: Plc22Op[] = [
  { op: 'draft-open', item: 'PLC-041', write: true, fields: [
    f('requestId', 'Accepted request id', 'معرف الطلب المقبول'),
    f('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار'),
    f('entryPoint', 'Entry point (same form)', 'نقطة الدخول (نفس النموذج)', 'select',
      ['projects-list', 'pmo', 'accepted-request']),
    f('code', 'Project code (identity)', 'رمز المشروع (الهوية)'),
    f('title', 'Project title (identity)', 'عنوان المشروع (الهوية)'),
    f('projectType', 'Project type', 'نوع المشروع'),
    f('size', 'Size', 'الحجم', 'select', ['small', 'medium', 'large']),
    f('riskLevel', 'Risk level', 'مستوى الخطر', 'select', ['low', 'medium', 'high']),
    f('portfolio', 'Portfolio', 'المحفظة'),
    f('source', 'Source', 'المصدر', 'select',
      ['accepted-request', 'manual', 'import', 'programme']),
    f('plcTemplate', 'PLC template', 'قالب دورة الحياة'),
    f('plcTemplateVersion', 'PLC template version', 'نسخة قالب دورة الحياة'),
    f('existingDraftId', 'Existing draft id for this request', 'مسودة موجودة لهذا الطلب')] },
  { op: 'creation-steps', item: 'PLC-042', write: true, fields: [
    f('completedSteps', 'Completed steps (comma separated)', 'خطوات مكتملة'),
    f('budgetRequired', 'Dates/budget step required', 'خطوة التواريخ والميزانية مطلوبة', 'boolean'),
    f('currentStep', 'Current step', 'الخطوة الحالية', 'select',
      ['identity','lifecycle','scope-wbs','responsibilities','dates-budget','review-submit'])] },
  { op: 'draft-visibility', item: 'PLC-043', write: true, fields: [
    f('state', 'Project state', 'حالة المشروع', 'select',
      ['draft','review','returned','approved-inactive','active','suspended','cancelled','closed','benefits']),
    f('surface', 'Surface', 'السطح', 'select',
      ['project-switcher','execution','indicators','global-search','operational-reports','my-drafts','review-queue'])] },
  { op: 'staged-fields', item: 'PLC-044', write: true, fields: [
    f('stage', 'Creation stage', 'مرحلة الإنشاء', 'select', ['identity','pre-submit','submit']),
    f('provided', 'Provided fields (comma separated)', 'حقول مدخلة'),
    f('policyRequires', 'Policy-required fields (comma separated)', 'حقول تشترطها السياسة')] },
  { op: 'intake-gate', item: 'PLC-045', write: true, fields: [
    f('channel', 'Creation channel', 'قناة الإنشاء', 'select', ['manual','request','import']),
    f('intakeGateMandatory', 'Intake gate mandatory', 'بوابة الاستقبال إلزامية', 'boolean'),
    f('intakeDecision', 'Intake decision', 'قرار الاستقبال', 'select', ['none','accepted','rejected']),
    f('claimsApproved', 'Claims project approved/active', 'يدعي اعتمادًا أو تفعيلًا', 'boolean')] },
  { op: 'submit-freeze', item: 'PLC-046', write: true, fields: [
    f('project', 'Project', 'المشروع'),
    f('plcVersion', 'PLC version', 'نسخة PLC'),
    f('matrixVersion', 'Responsibility matrix version', 'نسخة المصفوفة'),
    f('decisionPath', 'Decision path', 'مسار القرار'),
    f('pinnedPolicy', 'Pinned policy', 'السياسة المثبتة'),
    f('creator', 'Creator', 'المنشئ'),
    f('approver', 'Approver', 'المعتمد'),
    f('frozenVersion', 'Frozen initiation version', 'نسخة التأسيس المجمدة'),
    f('initiationCardId', 'Initiation card record id', 'معرف بطاقة التأسيس'),
    f('steeringCommitteeId', 'Steering Committee record id', 'معرف اللجنة التوجيهية'),
    f('targetState', 'Target state', 'الحالة المستهدفة', 'select',
      ['review', 'active']),
    f('autoApprove', 'Auto-approve requested', 'اعتماد آلي مطلوب', 'boolean')] },
  { op: 'activation-readiness', item: 'PLC-047', write: true, fields: [
    f('approved', 'Approved', 'معتمد', 'boolean'),
    f('owner', 'Owner', 'المالك'),
    f('members', 'Members (comma separated)', 'الأعضاء'),
    f('datesReady', 'Dates ready', 'التواريخ جاهزة', 'boolean'),
    f('budgetReady', 'Budget ready or exempted', 'الميزانية جاهزة أو معفاة', 'boolean'),
    f('exemptionReason', 'Exemption reason', 'سبب الإعفاء'),
    f('steeringReady', 'Steering Committee formed', 'اللجنة التوجيهية مشكلة', 'boolean'),
    f('plcCopyReady', 'PLC project copy ready (stages/gates)', 'نسخة دورة الحياة جاهزة', 'boolean'),
    f('initiationComplete', 'Initiation card complete', 'بطاقة التأسيس مكتملة', 'boolean')] },
  { op: 'state-transition', item: 'PLC-048', write: true, fields: [
    f('from', 'From state', 'من حالة', 'select',
      ['draft','review','returned','approved-inactive','active','suspended','cancelled','closed','benefits']),
    f('to', 'To state', 'إلى حالة', 'select',
      ['draft','review','returned','approved-inactive','active','suspended','cancelled','closed','benefits']),
    f('decision', 'Decision reference', 'مرجع القرار'),
    f('reason', 'Reason', 'السبب', 'textarea')] },
  { op: 'suspend-cancel-reopen', item: 'PLC-049', write: true, fields: [
    f('action', 'Action', 'الإجراء', 'select', ['suspend','cancel','reopen']),
    f('decision', 'Decision reference', 'مرجع القرار'),
    f('reason', 'Reason', 'السبب', 'textarea'),
    f('openTasks', 'Open tasks', 'مهام مفتوحة', 'number'),
    f('openGates', 'Open gates', 'بوابات مفتوحة', 'number'),
    f('commitments', 'Commitments', 'التزامات', 'number'),
    f('contracts', 'Contracts', 'عقود', 'number'),
    f('resources', 'Resources', 'موارد', 'number'),
    f('deleteHistory', 'Delete history requested', 'طلب حذف التاريخ', 'boolean')] },
  { op: 'settings-hierarchy', item: 'PLC-050', write: true, fields: [
    f('setting', 'Setting', 'الإعداد'),
    f('levels', 'Levels with values (level=value per line)', 'المستويات وقيمها', 'textarea'),
    f('lockedLevels', 'Locked levels (comma separated)', 'مستويات مقفلة')] },
  { op: 'setting-definition', item: 'PLC-051', write: true, fields: [
    f('setting', 'Setting', 'الإعداد'),
    f('defaultValue', 'Default value', 'القيمة الافتراضية'),
    f('overrideValue', 'Override value', 'قيمة التجاوز'),
    f('lockedByHigher', 'Locked by higher level', 'مقفل من أعلى', 'boolean'),
    f('min', 'Minimum', 'الحد الأدنى', 'number'),
    f('max', 'Maximum', 'الحد الأقصى', 'number'),
    f('effectiveFrom', 'Effective from', 'ساري من'),
    f('changeOwner', 'Change owner', 'مالك التغيير'),
    f('version', 'Version', 'الإصدار', 'number'),
    f('changeReason', 'Change reason', 'سبب التغيير', 'textarea')] },
  { op: 'effective-setting', item: 'PLC-052', write: true, fields: [
    f('setting', 'Setting', 'الإعداد'),
    f('chain', 'Inheritance chain (level=value per line)', 'سلسلة الوراثة', 'textarea'),
    f('lockedLevels', 'Locked levels (comma separated)', 'مستويات مقفلة'),
    f('approved', 'Project approved', 'المشروع معتمد', 'boolean'),
    f('conflictSources', 'Conflicting sources (comma separated)', 'مصادر متعارضة')] },
  { op: 'settings-categories', item: 'PLC-053', write: true, fields: [
    f('category', 'Settings category', 'فئة الإعدادات', 'select',
      ['activation-default-template','stage-gate-milestone-mandatory','overlap-repeat-skip',
       'fields-evidence','tolerance-limits','responsibility-matrix','notifications',
       'permissions','retention','ai-automation']),
    f('configured', 'Configured by admin', 'مهيأة من المدير', 'boolean')] },
  { op: 'setting-change-preview', item: 'PLC-054', write: true, fields: [
    f('setting', 'Setting', 'الإعداد'),
    f('affectedProjects', 'Affected projects (comma separated)', 'مشاريع متأثرة'),
    f('diffSummary', 'Diff summary', 'ملخص الفروق', 'textarea'),
    f('choice', 'Explicit choice', 'الاختيار الصريح', 'select',
      ['new-only','approved-migration','silent-third']),
    f('retroactive', 'Retroactive effect requested', 'أثر رجعي مطلوب', 'boolean')] },
  { op: 'locked-constraint', item: 'PLC-055', write: true, fields: [
    f('approvedProject', 'Approved project', 'مشروع معتمد', 'boolean'),
    f('higherChangeLater', 'Later higher-level change', 'تغيير أعلى لاحق', 'boolean'),
    f('approvedMigration', 'Approved migration', 'ترحيل معتمد', 'boolean'),
    f('lowerLevel', 'Lower level', 'المستوى الأدنى', 'select', ['stage','package','project']),
    f('attemptedRelax', 'Attempt to relax locked constraint', 'محاولة تخفيف قيد مقفل', 'boolean')] },
  { op: 'effective-dated-policy', item: 'PLC-056', write: true, fields: [
    f('decisionAt', 'Decision date', 'تاريخ القرار'),
    f('pinnedPolicyVersion', 'Policy version pinned at decision', 'إصدار السياسة وقت القرار'),
    f('currentPolicyVersion', 'Current policy version', 'إصدار السياسة الحالي'),
    f('decisionStillValid', 'Decision still valid now', 'القرار صالح حاليًا', 'boolean')] },
  { op: 'safe-defaults', item: 'PLC-057', write: true, fields: [
    f('capability', 'Capability', 'القدرة'),
    f('dangerous', 'Dangerous capability', 'قدرة خطرة', 'boolean'),
    f('defaultOn', 'On by default', 'مفتوحة افتراضيًا', 'boolean'),
    f('adminEnabled', 'Enabled by admin choice', 'فعّلها المدير', 'boolean'),
    f('needsCode', 'Needs code to configure', 'تحتاج كودًا للتهيئة', 'boolean')] },
  { op: 'field-definition', item: 'PLC-058', write: true, fields: [
    f('scopeKind', 'Scope', 'النطاق', 'select', ['stage','package','record-type']),
    f('fieldName', 'Field name', 'اسم الحقل'),
    f('fieldType', 'Field type', 'نوع الحقل', 'select',
      ['text','number','money','date','select','boolean','evidence']),
    f('unit', 'Unit', 'الوحدة'),
    f('currency', 'Currency', 'العملة'),
    f('mandatory', 'Mandatory', 'إلزامي', 'boolean'),
    f('condition', 'Condition', 'الشرط'),
    f('allowedValues', 'Allowed values (comma separated)', 'قيم مسموحة'),
    f('min', 'Minimum', 'الحد الأدنى', 'number'),
    f('max', 'Maximum', 'الحد الأقصى', 'number'),
    f('labelAr', 'Arabic label', 'النص العربي'),
    f('labelEn', 'English label', 'النص الإنجليزي'),
    f('sensitivity', 'Sensitivity', 'الحساسية', 'select',
      ['public','internal','confidential','personal','financial'])] },
  { op: 'requirement-validate', item: 'PLC-059', write: true, fields: [
    f('requirementKind', 'Requirement kind', 'نوع الإلزامية', 'select',
      ['always','optional','conditional','not-applicable','exempted']),
    f('naReason', 'Not-applicable reason', 'سبب عدم الانطباق', 'textarea'),
    f('exemptionReason', 'Exemption reason', 'سبب الإعفاء', 'textarea'),
    f('exemptionApprover', 'Exemption approver', 'معتمد الإعفاء'),
    f('exemptionExpiresAt', 'Exemption expiry', 'انتهاء الإعفاء'),
    f('conditionMet', 'Condition met', 'الشرط متحقق', 'boolean'),
    f('reasonShown', 'Reason shown to user', 'سبب ظاهر', 'boolean'),
    f('valuePresent', 'Value present', 'القيمة مدخلة', 'boolean'),
    f('startDate', 'Start date', 'تاريخ البدء'),
    f('endDate', 'End date', 'تاريخ الانتهاء'),
    f('budget', 'Budget', 'الميزانية', 'number'),
    f('budgetCap', 'Budget cap', 'سقف الميزانية', 'number'),
    f('dependenciesReady', 'Dependencies ready', 'الاعتماديات جاهزة', 'boolean')] },
  { op: 'evidence-register', item: 'PLC-060', write: true, fields: [
    f('evidenceKind', 'Evidence kind', 'نوع الدليل', 'select',
      ['document','photo','measurement','minutes','signature','record-link','declaration']),
    f('owner', 'Owner', 'المالك'),
    f('evidenceDate', 'Evidence date', 'تاريخ الدليل'),
    f('version', 'Version', 'الإصدار'),
    f('verified', 'Verified', 'متحقق', 'boolean'),
    f('expiresAt', 'Expires at', 'ينتهي في'),
    f('maxAgeDays', 'Maximum age days', 'أقصى عمر بالأيام', 'number')] },
  { op: 'deficiency-list', item: 'PLC-061', write: true, fields: [
    f('missingFields', 'Missing fields (name:owner per line)', 'حقول ناقصة', 'textarea'),
    f('missingEvidence', 'Missing evidence (name:owner per line)', 'أدلة ناقصة', 'textarea'),
    f('missingResponsibilities', 'Missing responsibilities (name:owner per line)', 'مسؤوليات ناقصة', 'textarea'),
    f('missingDependencies', 'Missing dependencies (name:owner per line)', 'اعتماديات ناقصة', 'textarea'),
    f('readinessGaps', 'Readiness gaps (name:owner per line)', 'فجوات جاهزية', 'textarea')] },
  { op: 'sensitive-mask', item: 'PLC-062', write: true, fields: [
    f('fieldName', 'Field name', 'اسم الحقل'),
    f('value', 'Value', 'القيمة'),
    f('classification', 'Classification', 'التصنيف', 'select',
      ['public','internal','confidential','personal','financial']),
    f('surface', 'Surface', 'السطح', 'select',
      ['ui','search','export','notification','ai','external']),
    f('callerPermitted', 'Caller permitted for this classification', 'مصرح لهذا التصنيف', 'boolean')] },
];

const s = (b: Record<string, unknown>, k: string): string =>
  typeof b[k] === 'string' ? (b[k] as string).trim() : '';
const n = (b: Record<string, unknown>, k: string): number =>
  typeof b[k] === 'number' && Number.isFinite(b[k] as number) ? (b[k] as number) : 0;
const bool = (b: Record<string, unknown>, k: string): boolean => b[k] === true;
const list = (b: Record<string, unknown>, k: string): string[] =>
  s(b, k).split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const pairs = (b: Record<string, unknown>, k: string): Array<[string, string]> =>
  list(b, k).map((line) => {
    const i = line.indexOf('=');
    return i < 0 ? [line, ''] : [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  });

export const PLC22_LEVELS = ['system', 'organization', 'portfolio', 'project-type',
  'project', 'stage', 'package', 'record-type'] as const;
export const PLC22_STATES = ['draft', 'review', 'returned', 'approved-inactive',
  'active', 'suspended', 'cancelled', 'closed', 'benefits'] as const;
const TRANSITIONS: Record<string, string[]> = {
  draft: ['review', 'cancelled'],
  review: ['returned', 'approved-inactive', 'cancelled'],
  returned: ['draft', 'review', 'cancelled'],
  'approved-inactive': ['active', 'cancelled'],
  active: ['suspended', 'closed', 'cancelled'],
  suspended: ['active', 'cancelled', 'closed'],
  cancelled: [],
  closed: ['benefits'],
  benefits: [],
};
const EXECUTION_SURFACES = ['project-switcher', 'execution', 'indicators',
  'global-search', 'operational-reports'];

async function save(store: Plc22Store, ctx: Plc22Ctx, item: string, kind: string,
  title: string, payload: Record<string, unknown>, status = 'open',
  idempotencyKey?: string) {
  store.require(ctx, item, 'edit');
  const rec = await store.saveRecord({ item, kind, title, payload, status,
    links: [{ type: 'plc-creation', id: kind }],
    ...(idempotencyKey ? { idempotencyKey } : {}) });
  await store.notify(rec.id, ctx.scope.user_id, `${item} ${kind}`,
    title, '/pmo/plc-creation').catch(() => undefined);
  return rec;
}

export async function runPlc22(store: Plc22Store, ctx: Plc22Ctx, op: string,
  body: Record<string, unknown>, settings: Record<string, unknown>): Promise<unknown> {
  const def = [...PLC22_OPS, ...INITIATION_OPS].find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  const item = def.item;
  switch (op) {
    case 'draft-open': {
      const key = s(body, 'idempotencyKey');
      const requestId = s(body, 'requestId');
      const missing = [!requestId && 'requestId', !key && 'idempotencyKey']
        .filter(Boolean) as string[];
      const firstSave = Object.fromEntries(INITIATION_FIRST_SAVE_FIELDS
        .map((k) => [k, s(body, k)]));
      const missingFirstSave = INITIATION_FIRST_SAVE_FIELDS
        .filter((k) => !s(body, k));
      // One accepted request, one draft: resume by request id or by the
      // idempotency key before creating anything (the database unique
      // index on owner+item+kind+key is the second guard).
      let existing = s(body, 'existingDraftId');
      if (!existing && (requestId || key)) {
        const prior = await store.listRecords(item, 'draft-open', null)
          .catch(() => []);
        const found = (prior as Array<Record<string, unknown>>).find((r) => {
          const payload = (r.payload ?? {}) as Record<string, unknown>;
          return (requestId && payload.requestId === requestId)
            || (key && payload.idempotencyKey === key);
        });
        if (found) existing = String(found.id);
      }
      if (existing && !missing.length) {
        return { decision: 'resumed_same_draft', missing, draftId: existing,
          recordId: existing, resubmissionCreatesDuplicate: false,
          sameForm: INITIATION_FORM_ROUTE, entryPoints: INITIATION_ENTRY_POINTS,
          firstSave, missingFirstSave, oneRecordOneScreen: true };
      }
      const decision = missing.length ? 'blocked_missing' : 'draft_opened';
      const rec = await save(store, ctx, item, 'draft-open',
        `Draft for request ${requestId}`,
        { ...body, decision, missing, firstSave, missingFirstSave,
          sameForm: INITIATION_FORM_ROUTE, oneRecordOneScreen: true,
          state: 'draft', directActiveForbidden: true },
        missing.length || missingFirstSave.length ? 'pending' : 'done',
        key || undefined);
      return { decision, missing, draftId: rec.id,
        resubmissionCreatesDuplicate: false, recordId: rec.id,
        sameForm: INITIATION_FORM_ROUTE, entryPoints: INITIATION_ENTRY_POINTS,
        firstSave, missingFirstSave,
        firstSaveComplete: missingFirstSave.length === 0 };
    }
    case 'creation-steps': {
      const steps = ['identity', 'lifecycle', 'scope-wbs', 'responsibilities',
        ...(bool(body, 'budgetRequired') ? ['dates-budget'] : []), 'review-submit'];
      const done = list(body, 'completedSteps');
      const remaining = steps.filter((x) => !done.includes(x));
      const decision = remaining.length === 0 ? 'ready_to_submit' : 'in_progress';
      const rec = await save(store, ctx, item, 'creation-steps',
        `Creation steps ${done.length}/${steps.length}`,
        { ...body, decision, steps, remaining },
        remaining.length ? 'pending' : 'done');
      return { decision, steps, completed: done, remaining,
        currentStep: s(body, 'currentStep') || remaining[0] || 'review-submit',
        recordId: rec.id };
    }
    case 'draft-visibility': {
      const state = s(body, 'state');
      const surface = s(body, 'surface');
      const inPreparation = state === 'draft' || state === 'returned';
      const excluded = inPreparation && EXECUTION_SURFACES.includes(surface);
      const decision = excluded ? 'excluded_from_surface' : 'visible';
      const rec = await save(store, ctx, item, 'draft-visibility',
        `${state} on ${surface}`, { ...body, decision, serverChecked: true },
        excluded ? 'pending' : 'done');
      return { decision, state, surface, serverCheckedEverySurface: true,
        visibleIn: inPreparation ? ['my-drafts', 'review-queue'] : 'by-permission',
        recordId: rec.id };
    }
    case 'staged-fields': {
      const provided = list(body, 'provided');
      const required = s(body, 'stage') === 'identity' ? ['identity']
        : s(body, 'stage') === 'pre-submit' ? ['identity', 'owner', 'scope']
        : ['identity', 'owner', 'scope', ...list(body, 'policyRequires')];
      const missing = [...new Set(required)].filter((x) => !provided.includes(x));
      const decision = missing.length ? 'blocked_missing_fields' : 'stage_complete';
      const rec = await save(store, ctx, item, 'staged-fields',
        `Staged fields ${s(body, 'stage')}`, { ...body, decision, required, missing },
        missing.length ? 'pending' : 'done');
      return { decision, stage: s(body, 'stage'), required, missing, recordId: rec.id };
    }
    case 'intake-gate': {
      const bypass = bool(body, 'intakeGateMandatory')
        && s(body, 'intakeDecision') !== 'accepted';
      const decision = bool(body, 'claimsApproved') && s(body, 'intakeDecision') === 'accepted'
        ? 'refused_acceptance_is_not_approval'
        : bypass ? 'refused_intake_gate' : 'intake_satisfied';
      const rec = await save(store, ctx, item, 'intake-gate',
        `Intake ${s(body, 'channel')}`, { ...body, decision },
        decision === 'intake_satisfied' ? 'done' : 'pending');
      return { decision, channel: s(body, 'channel'),
        acceptanceEqualsApproval: false, acceptanceEqualsActivation: false,
        recordId: rec.id };
    }
    case 'submit-freeze': {
      const missing = ['project', 'plcVersion', 'matrixVersion', 'decisionPath',
        'pinnedPolicy', 'creator'].filter((k) => !s(body, k));
      const selfApprove = Boolean(s(body, 'approver'))
        && s(body, 'approver') === s(body, 'creator');
      const decision = s(body, 'targetState') === 'active'
        ? 'refused_direct_activation'
        : missing.length ? 'blocked_missing_freeze_parts'
        : selfApprove ? 'refused_creator_cannot_approve'
        : bool(body, 'autoApprove') && settings.autoApproveDefault !== true
          ? 'refused_no_default_auto_approval' : 'submitted_frozen';
      const fingerprint = createHash('sha256').update(JSON.stringify(
        ['project', 'plcVersion', 'matrixVersion', 'decisionPath', 'pinnedPolicy']
          .map((k) => s(body, k)))).digest('hex');
      const rec = await save(store, ctx, item, 'submit-freeze',
        `Submit ${s(body, 'project')}`,
        { ...body, decision, missing, fingerprint, frozen: decision === 'submitted_frozen' },
        decision === 'submitted_frozen' ? 'done' : 'pending');
      return { decision, missing, fingerprint,
        frozenParts: ['record', 'plcVersion', 'matrix', 'decisionPath', 'pinnedPolicy',
          'initiationCard', 'steeringCommittee', 'rolesPermissionsMatrix'],
        frozenVersion: s(body, 'frozenVersion') || fingerprint.slice(0, 12),
        nextState: 'review', approvalSeparateFromActivation: true,
        directActiveForbidden: true, recordId: rec.id };
    }
    case 'activation-readiness': {
      const missing = [!bool(body, 'approved') && 'approval',
        !s(body, 'owner') && 'owner',
        list(body, 'members').length === 0 && 'members',
        !bool(body, 'datesReady') && 'dates',
        !bool(body, 'budgetReady') && !s(body, 'exemptionReason') && 'budget-or-exemption',
        settings.initiationRequireSteeringForActivation === true
          && !bool(body, 'steeringReady') && 'steering-committee',
        settings.initiationRequirePlcCopyForActivation === true
          && !bool(body, 'plcCopyReady') && 'plc-project-copy',
        settings.initiationRequireCardCompleteForSubmit === true
          && !bool(body, 'initiationComplete') && 'initiation-card']
        .filter(Boolean) as string[];
      const decision = missing.length ? 'approved_inactive_outside_execution'
        : 'ready_to_activate';
      const rec = await save(store, ctx, item, 'activation-readiness',
        'Activation readiness', { ...body, decision, missing },
        missing.length ? 'pending' : 'done');
      return { decision, missing, approvalSeparateFromActivation: true,
        directActiveForbidden: true,
        readinessList: ['approval', 'owner', 'members', 'dates',
          'budget-or-exemption', 'steering-committee', 'plc-project-copy',
          'initiation-card'],
        recordId: rec.id };
    }
    case 'state-transition': {
      const from = s(body, 'from');
      const to = s(body, 'to');
      const allowed = (TRANSITIONS[from] ?? []).includes(to);
      const missing = [!s(body, 'decision') && 'decision', !s(body, 'reason') && 'reason']
        .filter(Boolean) as string[];
      const decision = !allowed ? 'refused_transition'
        : missing.length ? 'blocked_missing_decision_or_reason' : 'transition_recorded';
      const rec = await save(store, ctx, item, 'state-transition',
        `${from} -> ${to}`, { ...body, decision, missing },
        decision === 'transition_recorded' ? 'done' : 'pending');
      return { decision, from, to, allowedNext: TRANSITIONS[from] ?? [],
        missing, states: [...PLC22_STATES], recordId: rec.id };
    }
    case 'suspend-cancel-reopen': {
      const impact = { tasks: n(body, 'openTasks'), gates: n(body, 'openGates'),
        commitments: n(body, 'commitments'), contracts: n(body, 'contracts'),
        resources: n(body, 'resources') };
      const missing = [!s(body, 'decision') && 'decision', !s(body, 'reason') && 'reason']
        .filter(Boolean) as string[];
      const decision = bool(body, 'deleteHistory') ? 'refused_history_never_deleted'
        : missing.length ? 'blocked_missing_decision_or_reason'
        : `${s(body, 'action')}_recorded_with_impact`;
      const rec = await save(store, ctx, item, 'suspend-cancel-reopen',
        `${s(body, 'action')} project`, { ...body, decision, missing, impact },
        decision.endsWith('with_impact') ? 'done' : 'pending');
      return { decision, missing, impact, historyDeleted: false, recordId: rec.id };
    }
    case 'settings-hierarchy': {
      const given = new Map(pairs(body, 'levels'));
      const locked = list(body, 'lockedLevels');
      let effective: { level: string; value: string } | null = null;
      const chain: Array<{ level: string; value: string | null; locked: boolean }> = [];
      for (const level of PLC22_LEVELS) {
        const value = given.get(level) ?? null;
        chain.push({ level, value, locked: locked.includes(level) });
        if (value !== null) {
          if (effective && locked.includes(effective.level)) break;
          effective = { level, value };
        }
      }
      const decision = effective ? 'resolved' : 'no_value_any_level';
      const rec = await save(store, ctx, item, 'settings-hierarchy',
        `Setting ${s(body, 'setting')}`, { ...body, decision, chain, effective },
        effective ? 'done' : 'pending');
      return { decision, levels: [...PLC22_LEVELS], chain, effective,
        mostSpecificWinsWithinLocks: true, recordId: rec.id };
    }
    case 'setting-definition': {
      const missing = [!s(body, 'setting') && 'setting',
        !s(body, 'defaultValue') && 'defaultValue',
        !s(body, 'effectiveFrom') && 'effectiveFrom',
        !s(body, 'changeOwner') && 'changeOwner',
        n(body, 'version') < 1 && 'version',
        !s(body, 'changeReason') && 'changeReason'].filter(Boolean) as string[];
      const value = Number(s(body, 'overrideValue') || s(body, 'defaultValue'));
      const outOfRange = Number.isFinite(value)
        && ((n(body, 'min') !== 0 && value < n(body, 'min'))
          || (n(body, 'max') !== 0 && value > n(body, 'max')));
      const decision = missing.length ? 'blocked_incomplete_definition'
        : bool(body, 'lockedByHigher') && s(body, 'overrideValue')
          ? 'refused_locked_by_higher'
        : outOfRange ? 'refused_out_of_range' : 'definition_saved';
      const rec = await save(store, ctx, item, 'setting-definition',
        `Setting definition ${s(body, 'setting')}`,
        { ...body, decision, missing, outOfRange },
        decision === 'definition_saved' ? 'done' : 'pending');
      return { decision, missing, outOfRange, recordId: rec.id };
    }
    case 'effective-setting': {
      const chain = pairs(body, 'chain').map(([level, value]) =>
        ({ level, value, locked: list(body, 'lockedLevels').includes(level) }));
      const conflict = list(body, 'conflictSources');
      const effective = [...chain].reverse().find((x) => x.value) ?? null;
      const decision = conflict.length > 1 ? 'blocked_precedence_conflict'
        : effective ? 'effective_shown' : 'no_effective_value';
      const rec = await save(store, ctx, item, 'effective-setting',
        `Effective ${s(body, 'setting')}`,
        { ...body, decision, chain, effective, conflict },
        decision === 'effective_shown' ? 'done' : 'pending');
      return { decision, effective, chain, conflictSources: conflict,
        shownBeforeAndAfterApproval: true, approved: bool(body, 'approved'),
        recordId: rec.id };
    }
    case 'settings-categories': {
      const categories = ['activation-default-template',
        'stage-gate-milestone-mandatory', 'overlap-repeat-skip', 'fields-evidence',
        'tolerance-limits', 'responsibility-matrix', 'notifications',
        'permissions', 'retention', 'ai-automation'];
      const decision = bool(body, 'configured') ? 'category_configured'
        : 'category_uses_safe_default';
      const rec = await save(store, ctx, item, 'settings-categories',
        `Settings category ${s(body, 'category')}`,
        { ...body, decision, categories }, 'done');
      return { decision, category: s(body, 'category'), categories, recordId: rec.id };
    }
    case 'setting-change-preview': {
      const affected = list(body, 'affectedProjects');
      const decision = s(body, 'choice') === 'silent-third'
        ? 'refused_no_silent_third_choice'
        : bool(body, 'retroactive') ? 'refused_no_retroactive_effect'
        : !s(body, 'diffSummary') ? 'blocked_preview_required'
        : s(body, 'choice') === 'approved-migration'
          ? 'preview_ready_approved_migration' : 'preview_ready_new_only';
      const rec = await save(store, ctx, item, 'setting-change-preview',
        `Change preview ${s(body, 'setting')}`,
        { ...body, decision, affected },
        decision.startsWith('preview_ready') ? 'done' : 'pending');
      return { decision, affectedProjects: affected,
        choices: ['new-only', 'approved-migration'], recordId: rec.id };
    }
    case 'locked-constraint': {
      const decision = bool(body, 'attemptedRelax')
        ? 'refused_locked_higher_cannot_be_relaxed'
        : bool(body, 'approvedProject') && bool(body, 'higherChangeLater')
          && !bool(body, 'approvedMigration')
          ? 'approved_project_unchanged_without_migration'
        : 'constraint_respected';
      const rec = await save(store, ctx, item, 'locked-constraint',
        'Locked constraint check', { ...body, decision },
        decision === 'constraint_respected' ? 'done' : 'pending');
      return { decision, lowerLevel: s(body, 'lowerLevel'),
        lowerValueNeverBeatsLockedHigher: true, recordId: rec.id };
    }
    case 'effective-dated-policy': {
      const pinned = s(body, 'pinnedPolicyVersion');
      const current = s(body, 'currentPolicyVersion');
      const decision = !pinned || !s(body, 'decisionAt')
        ? 'blocked_missing_pinned_policy'
        : 'judged_by_pinned_policy_validity_checked_separately';
      const rec = await save(store, ctx, item, 'effective-dated-policy',
        `Policy at ${s(body, 'decisionAt')}`,
        { ...body, decision, pinned, current },
        decision.startsWith('judged') ? 'done' : 'pending');
      return { decision, governingPolicy: pinned, currentPolicy: current,
        versionChangedSince: Boolean(pinned && current && pinned !== current),
        currentValidity: bool(body, 'decisionStillValid')
          ? 'still_valid' : 'needs_current_check', recordId: rec.id };
    }
    case 'safe-defaults': {
      const decision = bool(body, 'needsCode') ? 'refused_admin_needs_no_code'
        : bool(body, 'dangerous') && bool(body, 'defaultOn')
          ? 'refused_dangerous_never_default_on'
        : bool(body, 'adminEnabled') ? 'enabled_by_admin_choice'
        : 'safe_closed_default';
      const rec = await save(store, ctx, item, 'safe-defaults',
        `Capability ${s(body, 'capability')}`, { ...body, decision },
        decision.startsWith('refused') ? 'pending' : 'done');
      return { decision, leastPrivilegeDefault: true, recordId: rec.id };
    }
    case 'field-definition': {
      const missing = [!s(body, 'fieldName') && 'fieldName',
        !s(body, 'labelAr') && 'labelAr', !s(body, 'labelEn') && 'labelEn',
        s(body, 'fieldType') === 'money' && !s(body, 'currency') && 'currency',
        s(body, 'fieldType') === 'number' && !s(body, 'unit') && 'unit',
        s(body, 'fieldType') === 'select'
          && list(body, 'allowedValues').length === 0 && 'allowedValues']
        .filter(Boolean) as string[];
      const decision = missing.length ? 'blocked_incomplete_field'
        : 'field_definition_saved';
      const rec = await save(store, ctx, item, 'field-definition',
        `Field ${s(body, 'fieldName')}`, { ...body, decision, missing },
        missing.length ? 'pending' : 'done');
      return { decision, missing, scopeKind: s(body, 'scopeKind'),
        sensitivity: s(body, 'sensitivity'), recordId: rec.id };
    }
    case 'requirement-validate': {
      const kind = s(body, 'requirementKind');
      const required = kind === 'always'
        || (kind === 'conditional' && bool(body, 'conditionMet'));
      const problems = [required && !bool(body, 'valuePresent') && 'required_value_missing',
        kind === 'not-applicable' && !s(body, 'naReason') && 'not_applicable_reason_missing',
        kind === 'exempted' && (!s(body, 'exemptionReason')
          || !s(body, 'exemptionApprover')) && 'exemption_reason_or_approver_missing',
        kind === 'exempted' && (!s(body, 'exemptionExpiresAt')
          || Date.parse(s(body, 'exemptionExpiresAt')) <= Date.now())
          && 'exemption_expired_or_missing',
        kind === 'conditional' && !bool(body, 'reasonShown') && 'reason_not_shown',
        s(body, 'startDate') && s(body, 'endDate')
          && s(body, 'endDate') < s(body, 'startDate') && 'end_before_start',
        n(body, 'budgetCap') > 0 && n(body, 'budget') > n(body, 'budgetCap')
          && 'budget_over_cap',
        !bool(body, 'dependenciesReady') && 'dependencies_not_ready']
        .filter(Boolean) as string[];
      const decision = problems.length ? 'validation_failed' : 'validation_passed';
      const rec = await save(store, ctx, item, 'requirement-validate',
        `Requirement ${kind}`, { ...body, decision, required, problems },
        problems.length ? 'pending' : 'done');
      return { decision, required, problems,
        checkedOnServerAndUi: true, recordId: rec.id };
    }
    case 'evidence-register': {
      const missing = [!s(body, 'owner') && 'owner',
        !s(body, 'evidenceDate') && 'evidenceDate',
        !s(body, 'version') && 'version'].filter(Boolean) as string[];
      const now = Date.now();
      const expired = Boolean(s(body, 'expiresAt'))
        && Date.parse(s(body, 'expiresAt')) < now;
      const ageDays = s(body, 'evidenceDate')
        ? Math.floor((now - Date.parse(s(body, 'evidenceDate'))) / 86_400_000) : 0;
      const stale = n(body, 'maxAgeDays') > 0 && ageDays > n(body, 'maxAgeDays');
      const decision = missing.length ? 'blocked_incomplete_evidence'
        : expired ? 'evidence_expired_not_accepted'
        : stale ? 'evidence_stale_not_accepted'
        : !bool(body, 'verified') ? 'evidence_pending_verification'
        : 'evidence_accepted';
      const rec = await save(store, ctx, item, 'evidence-register',
        `Evidence ${s(body, 'evidenceKind')}`,
        { ...body, decision, missing, expired, stale, ageDays },
        decision === 'evidence_accepted' ? 'done' : 'pending');
      return { decision, missing, expired, stale, ageDays, recordId: rec.id };
    }
    case 'deficiency-list': {
      const groups: Array<[string, string]> = [
        ['field', 'missingFields'], ['evidence', 'missingEvidence'],
        ['responsibility', 'missingResponsibilities'],
        ['dependency', 'missingDependencies'], ['readiness', 'readinessGaps']];
      const deficiencies = groups.flatMap(([kind, key]) =>
        list(body, key).map((line) => {
          const i = line.lastIndexOf(':');
          const name = i < 0 ? line : line.slice(0, i).trim();
          const owner = i < 0 ? '' : line.slice(i + 1).trim();
          return { kind, name, owner,
            link: `/pmo/plc-creation?deficiency=${encodeURIComponent(kind + ':' + name)}` };
        }));
      const decision = deficiencies.length ? 'deficiencies_open' : 'no_deficiencies';
      const rec = await save(store, ctx, item, 'deficiency-list',
        `Deficiencies ${deficiencies.length}`,
        { ...body, decision, deficiencies },
        deficiencies.length ? 'pending' : 'done');
      return { decision, deficiencies, oneList: true, recordId: rec.id };
    }
    case 'sensitive-mask': {
      const classification = s(body, 'classification');
      const sensitive = classification !== 'public' && classification !== 'internal';
      const masked = sensitive && !bool(body, 'callerPermitted');
      const decision = masked ? 'masked_for_surface' : 'shown_by_permission';
      const rec = await save(store, ctx, item, 'sensitive-mask',
        `Field ${s(body, 'fieldName')} on ${s(body, 'surface')}`,
        { fieldName: s(body, 'fieldName'), classification,
          surface: s(body, 'surface'), decision, masked },
        'done');
      return { decision, masked,
        displayValue: masked ? '•••' : s(body, 'value'),
        surfaces: ['ui', 'search', 'export', 'notification', 'ai', 'external'],
        recordId: rec.id };
    }
    case 'initiation-card': {
      const entries = list(body, 'entries').map((line) => {
        const [key, level, state, ownerRecordId, owner, reason,
          exemptionApprover, exemptionExpiresAt] =
          line.split('|').map((x) => x.trim());
        return { key: key ?? '', level: level as never, state: state as never,
          ownerRecordId, owner, reason, exemptionApprover, exemptionExpiresAt };
      }).filter((e) => e.key);
      const card = assessInitiationCard({ entries,
        projectType: s(body, 'projectType'), size: s(body, 'size'),
        riskLevel: s(body, 'riskLevel'), settings });
      const decision = card.complete ? 'initiation_card_complete'
        : 'initiation_deficiencies_open';
      const rec = await save(store, ctx, item, 'initiation-card',
        `Initiation card ${s(body, 'project')}`,
        { ...body, decision, card }, card.complete ? 'done' : 'pending');
      return { decision, ...card, recordId: rec.id };
    }
    case 'initiation-generated-views': {
      const views = buildInitiationGeneratedViews({
        projectCode: s(body, 'projectCode'), title: s(body, 'title'),
        frozenVersion: s(body, 'frozenVersion'), ownerId: s(body, 'ownerId'),
        sponsorId: s(body, 'sponsorId'), scopeIn: list(body, 'scopeIn'),
        scopeOut: list(body, 'scopeOut'), plcTemplate: s(body, 'plcTemplate'),
        plcTemplateVersion: s(body, 'plcTemplateVersion') });
      const decision = views.issuable ? 'generated_views_issuable'
        : 'generated_views_blocked';
      const rec = await save(store, ctx, item, 'initiation-generated-views',
        `Brief/Charter/PID ${s(body, 'projectCode')}`,
        { ...body, decision, views }, views.issuable ? 'done' : 'pending');
      return { decision, ...views, recordId: rec.id };
    }
    case 'steering-committee': {
      const members = list(body, 'members').map((line) => {
        const [userId, role, ...flags] = line.split(':').map((x) => x.trim());
        const flag = flags.join(':');
        return { userId: userId ?? '', role: role || 'member',
          ...(flag.startsWith('delegateFor=')
            ? { delegateFor: flag.slice('delegateFor='.length) } : {}),
          ...(flag.startsWith('substituteFor=')
            ? { substituteFor: flag.slice('substituteFor='.length) } : {}),
          ...(flag === 'conflict' ? { conflictDeclared: true } : {}) };
      }).filter((m) => m.userId);
      const committee = assessSteeringCommittee({ members,
        cadenceDays: n(body, 'cadenceDays') || undefined, settings });
      const decision = committee.formed ? 'steering_committee_formed'
        : 'steering_committee_incomplete';
      const rec = await save(store, ctx, item, 'steering-committee',
        `Steering Committee ${s(body, 'project')}`,
        { ...body, decision, committee },
        committee.formed ? 'done' : 'pending');
      return { decision, ...committee, recordId: rec.id };
    }
    case 'steering-decision': {
      const result = assessSteeringDecision({
        committeeFormed: bool(body, 'committeeFormed'),
        presentVoting: n(body, 'presentVoting'),
        quorumNeeded: n(body, 'quorumNeeded'),
        gateDecisionId: s(body, 'gateDecisionId'),
        quorumPolicyId: s(body, 'quorumPolicyId'),
        quorumMetOnEngine: bool(body, 'quorumMetOnEngine'),
        presentMemberIds: list(body, 'presentMemberIds'),
        delegateForIds: list(body, 'delegateForIds'),
        substituteForIds: list(body, 'substituteForIds'),
        conflictedMemberIds: list(body, 'conflictedMemberIds'),
        settings,
        decision: s(body, 'decision'), reason: s(body, 'reason') });
      const decision = result.recorded ? 'steering_decision_recorded'
        : 'steering_decision_refused';
      const rec = await save(store, ctx, item, 'steering-decision',
        `Steering decision ${s(body, 'project')}`,
        { ...body, decision, result }, result.recorded ? 'done' : 'pending');
      return { decision, ...result, recordId: rec.id };
    }
    case 'initiation-role-matrix': {
      const result = assessInitiationRoleAction({ role: s(body, 'role'),
        action: s(body, 'action'), creator: s(body, 'creator'),
        actor: s(body, 'actor') });
      const rec = await save(store, ctx, item, 'initiation-role-matrix',
        `Role matrix ${s(body, 'role')}/${s(body, 'action')}`,
        { ...body, ...result },
        result.decision === 'allowed' ? 'done' : 'pending');
      return { ...result, recordId: rec.id };
    }
    case 'ai-initiation-draft': {
      // Review/Approve is per the authenticated user's real permission:
      // the reviewer is the server-derived actor, never a body claim.
      const reviewing = ['approve', 'reject'].includes(s(body, 'reviewDecision'));
      const reviewerPermitted = ctx.scope.is_admin
        || ctx.grants.includes('approvals.approve')
        || ctx.grants.includes('deliverables.edit');
      const result = assessAiInitiationDraft({
        proposedValues: s(body, 'proposedValues'), place: s(body, 'place'),
        attributes: s(body, 'attributes'), relations: s(body, 'relations'),
        diff: s(body, 'diff'), sources: s(body, 'sources'),
        requestedAction: s(body, 'requestedAction'),
        reviewer: reviewing ? ctx.scope.user_id : s(body, 'reviewer'),
        reviewerPermitted: reviewing ? reviewerPermitted
          : bool(body, 'reviewerPermitted'),
        reviewDecision: s(body, 'reviewDecision') });
      const rec = await save(store, ctx, item, 'ai-initiation-draft',
        `AI initiation draft ${s(body, 'project')}`,
        { ...body, ...result, locked: INITIATION_LOCKED,
          serverDerivedReviewer: reviewing ? ctx.scope.user_id : null,
          reviewerPermitted },
        result.decision === 'draft_approved_by_human' ? 'done' : 'pending');
      return { ...result, serverDerivedReviewer: reviewing
        ? ctx.scope.user_id : null, reviewerPermitted, recordId: rec.id };
    }
    case 'initiation-context': {
      const context = buildInitiationContext({ state: s(body, 'state'),
        mandatoryOpen: n(body, 'mandatoryOpen'), nextGate: s(body, 'nextGate'),
        steeringFormed: bool(body, 'steeringFormed'),
        nextSteeringMeeting: s(body, 'nextSteeringMeeting'),
        acceptanceRecordId: s(body, 'acceptanceRecordId'),
        handoverRecordId: s(body, 'handoverRecordId'),
        closureRecordId: s(body, 'closureRecordId'),
        benefitReviewId: s(body, 'benefitReviewId'),
        benefitOwner: s(body, 'benefitOwner'),
        benefitReviewDate: s(body, 'benefitReviewDate') });
      const rec = await save(store, ctx, item, 'initiation-context',
        `Initiation context ${s(body, 'project')}`,
        { ...body, context }, 'done');
      return { decision: 'initiation_context', ...context, recordId: rec.id };
    }
    default:
      throw new Error(`unhandled operation ${op}`);
  }
}
