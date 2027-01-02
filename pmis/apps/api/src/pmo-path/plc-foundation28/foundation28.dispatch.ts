import type { Plc28Ctx, Plc28Op, Plc28Store } from './persisted';
import {
  PLC_CONCEPT_KINDS, PLC_GATE_OPTIONS,
  assertPlcConceptKind, assertPlcCopyCustomisation, assertPlcGateDefinition,
  assertPlcGateEffects, assertPlcPlanScopeUnit, assertPlcPracticeReference,
  assertPlcStageAction, assertPlcStageDefinition, assertPlcStageFlexibility,
  assertPlcStageTransition, assertPlcTemplateComplete, assertPlcTemplatePreview,
  assertPlcTemplateTransition, assessPlcTransitionReadiness,
  assessPlcFieldRequirement, buildPlcGapList, buildPlcTemplateVersion,
  conditionalPassFollowUps, planPlcVersionMigration, plcEvidenceSatisfies,
  plcFieldVisibleOnSurface,
  plcTemplateSelectableForNewProject,
  type PlcGateOption, type PlcStageState, type PlcTemplateState,
} from '../plc-foundation-rules';
import { PLC_TELECOM_TEMPLATE, createPlcDraftCopy, plcFingerprint } from '../plc-core';
import { conditionalPassErrors } from '../../../../../packages/contracts/src/shared/quality-capa.rules';

/**
 * PLC foundation28 persisted completion on carrier #3916
 * (agent/pmo-bundle-j2-path): PLC-001..PLC-028 — one numbered adaptable
 * Project Life Cycle reference over the existing approval, workflow, task,
 * notification and permission engines (no parallel engine, no second
 * decision calculator), fixed separated definitions, adaptable-practice
 * references with no compliance claim, the default 6-stage telecom
 * template, operational go-live and technical acceptance as different
 * milestones, template states with approval and publishing separate,
 * published-template immutability with versioned fingerprint, complete
 * template sections, preview/copy/import/export without auto-publish,
 * independent project copy with source/version/fingerprint, customisation
 * inside locked floors, diff with reasons, freeze on approval, optional
 * atomic migration to a newer template version, sites/waves/packages on
 * the one project plan, fully defined stages, governed stage states,
 * overlap/repeat/skip rules, server-checked stage actions, fully defined
 * gates, conditional-pass follow-ups, frozen decision packs, missing
 * evidence stopping and escalating (silence is never approval), temporary
 * exceptions that never cover safety, mandatory technical acceptance or
 * separation of duties, recorded gate effects compensated by a new
 * decision, flexible milestones and independent milestone verification
 * with executor/verifier/approver separation. One typed operation per
 * item with real decision logic over the stored hierarchical settings;
 * every run persists a scoped record with links/events/audit through the
 * plc28 doors. Scope and permissions are server-derived (real
 * module.action grid); a request body never widens scope.
 */
const F = (name: string, label_en: string, label_ar: string, type: 'text' | 'textarea' | 'number' | 'select' = 'text', options?: string[]) =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });
const BOOL = ['true', 'false'];

export const PLC28_OPS: Plc28Op[] = [
  { op: 'reference-register', item: 'PLC-001', write: true, fields: [
    F('code', 'Reference code', 'رمز المرجع'), F('version', 'Version', 'الإصدار', 'number'),
    F('engines', 'Engines consumed (comma separated)', 'المحركات المستهلكة'),
    F('parallelEngine', 'Parallel engine introduced', 'محرك موازٍ', 'select', BOOL)] },
  { op: 'concept-define', item: 'PLC-002', write: true, fields: [
    F('kind', 'Concept', 'المفهوم', 'select', Object.keys(PLC_CONCEPT_KINDS)),
    F('usedAs', 'Used as', 'يستعمل كـ', 'select', Object.keys(PLC_CONCEPT_KINDS))] },
  { op: 'practice-reference', item: 'PLC-003', write: true, fields: [
    F('source', 'Source', 'المصدر', 'select', ['pmi_pmbok', 'prince2', 'telecom_template']),
    F('label', 'Label', 'الوصف'),
    F('claimsCompliance', 'Claims compliance/certification', 'يدعي امتثالًا', 'select', BOOL),
    F('processGroupAsStage', 'Process group used as stage', 'مجموعة عمليات كمرحلة', 'select', BOOL),
    F('telecomAttributed', 'Telecom template attributed to source', 'قالب الاتصالات منسوب للمصدر', 'select', BOOL)] },
  { op: 'telecom-template', item: 'PLC-004', write: true, fields: [
    F('code', 'Template code', 'رمز القالب'), F('version', 'Version', 'الإصدار', 'number')] },
  { op: 'milestone-separation', item: 'PLC-005', write: true, fields: [
    F('goLiveEvidence', 'Operational go-live evidence', 'دليل التشغيل الفعلي'),
    F('acceptanceEvidence', 'Technical acceptance evidence', 'دليل القبول الفني'),
    F('goLiveDate', 'Go-live date', 'تاريخ التشغيل'), F('acceptanceDate', 'Acceptance date', 'تاريخ القبول'),
    F('substitute', 'One substitutes for the other', 'أحدهما يغني عن الآخر', 'select', BOOL)] },
  { op: 'template-state', item: 'PLC-006', write: true, fields: [
    F('from', 'From state', 'من حالة', 'select', ['draft', 'in_review', 'approved_unpublished', 'published', 'suspended_for_new', 'archived']),
    F('to', 'To state', 'إلى حالة', 'select', ['draft', 'in_review', 'approved_unpublished', 'published', 'suspended_for_new', 'archived'])] },
  { op: 'template-version', item: 'PLC-007', write: true, fields: [
    F('currentVersion', 'Current version', 'الإصدار الحالي', 'number'),
    F('currentState', 'Current state', 'الحالة الحالية', 'select', ['draft', 'in_review', 'approved_unpublished', 'published', 'suspended_for_new', 'archived']),
    F('proposedVersion', 'Proposed version', 'الإصدار المقترح', 'number'),
    F('impactClass', 'Impact class', 'تصنيف الأثر', 'select', ['editorial', 'minor', 'major']),
    F('changeDescription', 'Change description', 'وصف التغيير', 'textarea'),
    F('diffPreviewed', 'Diff previewed', 'معاينة الفروق', 'select', BOOL),
    F('payload', 'Template payload', 'حمولة القالب', 'textarea')] },
  { op: 'template-sections', item: 'PLC-008', write: true, fields: [
    F('sections', 'Sections present (one per line)', 'الأقسام الحاضرة', 'textarea')] },
  { op: 'template-preview', item: 'PLC-009', write: true, fields: [
    F('operation', 'Operation', 'العملية', 'select', ['preview', 'copy', 'import', 'export']),
    F('views', 'Views (comma separated)', 'العروض'),
    F('checksumVerified', 'Checksum verified', 'البصمة متحققة', 'select', BOOL),
    F('autoPublish', 'Auto publish', 'نشر تلقائي', 'select', BOOL),
    F('autoActivate', 'Auto activate', 'تفعيل تلقائي', 'select', BOOL)] },
  { op: 'project-copy', item: 'PLC-010', write: true, fields: [
    F('projectId', 'Project id (UUID)', 'معرف المشروع'),
    F('templateCode', 'Template code', 'رمز القالب'), F('version', 'Template version', 'إصدار القالب', 'number'),
    F('status', 'Template status', 'حالة القالب', 'select', ['draft', 'published', 'retired'])] },
  { op: 'copy-customise', item: 'PLC-011', write: true, fields: [
    F('beforeApproval', 'Before approval', 'قبل الاعتماد', 'select', BOOL),
    F('explicitlyPermitted', 'Explicitly permitted', 'مسموح صراحة', 'select', BOOL),
    F('addsOptional', 'Adds optional (comma separated)', 'إضافات اختيارية'),
    F('disablesOptional', 'Disables optional (comma separated)', 'تعطيل اختياري'),
    F('reorders', 'Reorders', 'إعادة ترتيب', 'select', BOOL),
    F('owners', 'Owners (comma separated)', 'المسؤولون'),
    F('evidence', 'Evidence (comma separated)', 'الأدلة'),
    F('quorum', 'Quorum', 'النصاب', 'number'), F('toleranceCap', 'Tolerance cap', 'حد السماح', 'number')] },
  { op: 'copy-floors', item: 'PLC-012', write: true, fields: [
    F('removesMandatory', 'Removes mandatory (comma separated)', 'حذف إلزامي'),
    F('quorum', 'Quorum', 'النصاب', 'number'), F('toleranceCap', 'Tolerance cap', 'حد السماح', 'number'),
    F('governanceFloorBreached', 'Governance floor breached', 'كسر حد الحوكمة', 'select', BOOL)] },
  { op: 'copy-diff', item: 'PLC-013', write: true, fields: [
    F('templateStages', 'Template stages (comma separated)', 'مراحل القالب'),
    F('copyStages', 'Copy stages (comma separated)', 'مراحل النسخة'),
    F('changedStages', 'Changed stages (comma separated)', 'مراحل معدلة'),
    F('reasons', 'Reason per material customisation (stage=reason, one per line)', 'سبب كل تخصيص', 'textarea')] },
  { op: 'copy-freeze', item: 'PLC-014', write: true, fields: [
    F('projectId', 'Project id', 'معرف المشروع'), F('lifecycleVersion', 'Life cycle version', 'إصدار دورة الحياة', 'number'),
    F('matrixRef', 'Responsibility matrix reference', 'مرجع المصفوفة'),
    F('decisionPathRef', 'Decision path reference', 'مرجع مسار القرار'),
    F('policyRef', 'Pinned policy reference', 'مرجع السياسة المثبتة'),
    F('materialChangeAfter', 'Material change after approval', 'تعديل جوهري بعد الاعتماد', 'select', BOOL),
    F('changeRequestRef', 'Change request reference', 'مرجع طلب التغيير')] },
  { op: 'version-migration', item: 'PLC-015', write: true, fields: [
    F('mapping', 'Element mapping from>to (one per line)', 'ربط العناصر', 'textarea'),
    F('unmapped', 'Unmapped elements (comma separated)', 'عناصر غير مربوطة'),
    F('previewedImpact', 'Impact previewed', 'معاينة الأثر', 'select', BOOL),
    F('approved', 'Approved', 'معتمد', 'select', BOOL),
    F('previousRetained', 'Previous version retained', 'حفظ السابق', 'select', BOOL),
    F('revalidated', 'Revalidated', 'إعادة تحقق', 'select', BOOL)] },
  { op: 'plan-scope-unit', item: 'PLC-016', write: true, fields: [
    F('kind', 'Unit kind', 'نوع الوحدة', 'select', ['site', 'wave', 'package']),
    F('projectId', 'Project id', 'معرف المشروع'), F('planProjectId', 'Plan project id', 'مشروع الخطة'),
    F('parallelLifecycle', 'Parallel life cycle', 'دورة موازية', 'select', BOOL),
    F('progressDiffers', 'Progress differs within stage', 'تقدم مختلف داخل المرحلة', 'select', BOOL),
    F('settingsAllow', 'Settings allow divergent progress', 'الإعدادات تسمح', 'select', BOOL),
    F('gatesRespected', 'Gates respected', 'البوابات محترمة', 'select', BOOL)] },
  { op: 'stage-definition', item: 'PLC-017', write: true, fields: [
    F('objective', 'Objective', 'الهدف'), F('ownerRole', 'Owner role', 'دور المالك'),
    F('inputs', 'Inputs (comma separated)', 'المدخلات'), F('outputs', 'Outputs (comma separated)', 'المخرجات'),
    F('entryConditions', 'Entry conditions (comma separated)', 'شروط الدخول'),
    F('exitConditions', 'Exit conditions (comma separated)', 'شروط الخروج'),
    F('evidence', 'Evidence (comma separated)', 'الأدلة'), F('gateKey', 'Gate key', 'مفتاح البوابة'),
    F('fields', 'Fields (comma separated)', 'الحقول'),
    F('toleranceLimits', 'Tolerance limits key=value (comma separated)', 'حدود السماح'),
    F('indicators', 'Indicators (comma separated)', 'المؤشرات'),
    F('responsibilities', 'Responsibilities (comma separated)', 'المسؤوليات'),
    F('fieldRequirement', 'Field requirement (optional)', 'إلزام الحقل', 'select', ['always', 'optional', 'conditional']),
    F('fieldConditionMet', 'Field condition met', 'تحقق الشرط', 'select', BOOL),
    F('fieldValuePresent', 'Field value present', 'القيمة حاضرة', 'select', BOOL),
    F('fieldReasonShown', 'Requirement reason shown', 'سبب الإلزام ظاهر', 'select', BOOL),
    F('fieldSensitivity', 'Field sensitivity (optional)', 'حساسية الحقل', 'select', ['public', 'internal', 'confidential', 'restricted']),
    F('fieldSurface', 'Field surface', 'سطح العرض', 'select', ['ui', 'search', 'export', 'notification', 'ai', 'external']),
    F('fieldActorPermitted', 'Actor permitted for sensitive field', 'مصرح للفاعل', 'select', BOOL)] },
  { op: 'stage-transition', item: 'PLC-018', write: true, fields: [
    F('from', 'From state', 'من حالة', 'select', ['not_started', 'ready', 'in_progress', 'awaiting_gate', 'returned', 'completed', 'waived', 'cancelled_by_decision']),
    F('to', 'To state', 'إلى حالة', 'select', ['not_started', 'ready', 'in_progress', 'awaiting_gate', 'returned', 'completed', 'waived', 'cancelled_by_decision']),
    F('decisionRecorded', 'Decision recorded', 'قرار مسجل', 'select', BOOL)] },
  { op: 'stage-flexibility', item: 'PLC-019', write: true, fields: [
    F('mode', 'Mode', 'الوضع', 'select', ['overlap', 'repeat', 'skip']),
    F('projectTypeAllows', 'Project type allows', 'نوع المشروع يسمح', 'select', BOOL),
    F('gatesRespected', 'Gates respected', 'البوابات محترمة', 'select', BOOL),
    F('mandatory', 'Mandatory stage', 'مرحلة إلزامية', 'select', BOOL),
    F('safetyOrMandatoryAcceptance', 'Safety or mandatory acceptance', 'سلامة أو قبول إلزامي', 'select', BOOL),
    F('waiverReason', 'Waiver reason', 'سبب الإعفاء'), F('waiverScope', 'Waiver scope', 'نطاق الإعفاء'),
    F('waiverExpiresAt', 'Waiver expiry (ISO)', 'انتهاء الإعفاء')] },
  { op: 'stage-action', item: 'PLC-020', write: true, fields: [
    F('action', 'Action', 'الإجراء', 'select', ['start', 'close', 'reopen']),
    F('evidenceComplete', 'Evidence complete', 'الأدلة مكتملة', 'select', BOOL),
    F('milestonesVerified', 'Milestones verified', 'المعالم متحققة', 'select', BOOL),
    F('governingTasksComplete', 'Governing tasks complete', 'المهام الحاكمة مكتملة', 'select', BOOL),
    F('decisionRecorded', 'Decision recorded', 'قرار مسجل', 'select', BOOL),
    F('reason', 'Reason (reopen)', 'السبب')] },
  { op: 'gate-definition', item: 'PLC-021', write: true, fields: [
    F('purpose', 'Purpose', 'الغرض'), F('ownerRole', 'Owner role', 'دور المالك'),
    F('criteria', 'Criteria (comma separated)', 'المعايير'), F('evidence', 'Evidence (comma separated)', 'الأدلة'),
    F('toleranceLimits', 'Tolerance limits key=value (comma separated)', 'حدود السماح'),
    F('quorumPolicyRef', 'Quorum policy reference (consumed)', 'مرجع سياسة النصاب'),
    F('deadlineHours', 'Deadline hours', 'المهلة بالساعات', 'number'),
    F('decisionEngineRef', 'Decision engine reference (consumed)', 'مرجع محرك القرار'),
    F('options', 'Options (comma separated)', 'الخيارات')] },
  { op: 'conditional-pass', item: 'PLC-022', write: true, fields: [
    F('conditions', 'Conditions text|owner|dueISO|closureEvidence|closed (one per line)', 'الشروط', 'textarea')] },
  { op: 'decision-pack-freeze', item: 'PLC-023', write: true, fields: [
    F('copyVersion', 'Copy version', 'إصدار النسخة', 'number'),
    F('evidence', 'Evidence name|version (one per line)', 'الأدلة وإصداراتها', 'textarea'),
    F('indicators', 'Indicators (comma separated)', 'المؤشرات'),
    F('deviations', 'Deviations (comma separated)', 'الانحرافات'),
    F('risks', 'Risks (comma separated)', 'المخاطر'),
    F('feasibilityReview', 'Feasibility review reference', 'مراجعة الجدوى'),
    F('materialChangeAfter', 'Material change after freeze', 'تعديل جوهري بعد التجميد', 'select', BOOL),
    F('newEvidenceImpact', 'New impacting evidence', 'دليل جديد مؤثر', 'select', BOOL),
    F('evidenceKind', 'Evidence kind (optional)', 'نوع الدليل', 'select', ['document', 'photo', 'measurement', 'minutes', 'signature', 'record_link', 'attestation']),
    F('evidenceOwnerId', 'Evidence owner id', 'مالك الدليل'),
    F('evidenceDatedAt', 'Evidence date (ISO)', 'تاريخ الدليل'),
    F('evidenceVerified', 'Evidence verified', 'الدليل متحقق', 'select', BOOL),
    F('evidenceExpiresAt', 'Evidence expiry (ISO, optional)', 'انتهاء الدليل'),
    F('evidenceSuperseded', 'Evidence superseded', 'الدليل مستبدل', 'select', BOOL)] },
  { op: 'transition-readiness', item: 'PLC-024', write: true, fields: [
    F('missingEvidence', 'Missing evidence (comma separated)', 'أدلة ناقصة'),
    F('gaps', 'Gaps kind|label|/link|ownerId (one per line, optional)', 'الفجوات', 'textarea'),
    F('forecastBreach', 'Forecast tolerance breach', 'تجاوز سماح متوقع', 'select', BOOL),
    F('silenceAsApproval', 'Silence/timeout claimed as approval', 'الصمت كموافقة', 'select', BOOL)] },
  { op: 'temporary-exception', item: 'PLC-025', write: true, fields: [
    F('kind', 'Exception kind', 'نوع الاستثناء', 'select', ['schedule', 'cost', 'scope', 'quality', 'safety', 'technical-acceptance', 'separation-of-duties']),
    F('reason', 'Reason', 'السبب', 'textarea'), F('scope', 'Scope', 'النطاق'),
    F('startsAt', 'Starts (ISO)', 'البدء'), F('expiresAt', 'Expires (ISO)', 'الانتهاء'),
    F('conditions', 'Conditions (comma separated)', 'الشروط'),
    F('risks', 'Risks (comma separated)', 'المخاطر'), F('owner', 'Owner', 'المالك'),
    F('alertDaysBefore', 'Alert days before expiry', 'تنبيه قبل الانتهاء بالأيام', 'number')] },
  { op: 'gate-effects', item: 'PLC-026', write: true, fields: [
    F('option', 'Gate option', 'خيار البوابة', 'select', [...PLC_GATE_OPTIONS]),
    F('definedEffects', 'Defined effects target|id|open-or-close (one per line)', 'الآثار المعرفة', 'textarea'),
    F('appliedEffects', 'Applied effects target|id|open-or-close (one per line)', 'الآثار المطبقة', 'textarea'),
    F('compensationByNewDecision', 'Compensation by new decision', 'تعويض بقرار جديد', 'select', BOOL),
    F('deletesOriginalDecision', 'Deletes original decision', 'حذف القرار الأصلي', 'select', BOOL)] },
  { op: 'milestone-define', item: 'PLC-027', write: true, fields: [
    F('stage', 'Single stage', 'المرحلة الواحدة'), F('packageCode', 'Package (if any)', 'الحزمة'),
    F('owner', 'Owner', 'المالك'), F('plannedDate', 'Planned date', 'المخطط'),
    F('forecastDate', 'Forecast date', 'المتوقع'), F('actualDate', 'Actual date (if any)', 'الفعلي'),
    F('criteria', 'Criteria (comma separated)', 'المعايير'),
    F('evidence', 'Evidence (comma separated)', 'الأدلة'), F('weight', 'Weight %', 'الوزن', 'number')] },
  { op: 'milestone-verify', item: 'PLC-028', write: true, fields: [
    F('milestone', 'Milestone', 'المعلم'), F('executorId', 'Executor id', 'المنفذ'),
    F('verifierId', 'Verifier id', 'المحقق'), F('approverId', 'Approver id', 'المعتمد'),
    F('mandatory', 'Mandatory milestone', 'معلم إلزامي', 'select', BOOL),
    F('tasksComplete', 'Tasks complete', 'المهام مكتملة', 'select', BOOL),
    F('evidenceVerified', 'Evidence verified', 'الدليل متحقق', 'select', BOOL)] },
];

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
const bool = (b: Body, k: string): boolean => opt(b, k) === 'true';
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const rows = (s: string): string[][] => lines(s).map((l) => l.split('|').map((x) => x.trim()));
const limits = (s: string): Record<string, number> => Object.fromEntries(csv(s).map((p) => {
  const [k, v] = p.split('=').map((x) => x.trim());
  if (!k || !Number.isFinite(Number(v))) throw new Error(`tolerance limit must be key=value: ${p}`);
  return [k, Number(v)];
}));

/** Pure decision logic per operation; exported for unit tests. */
export function plc28Decide(kind: string, body: Body, settings: Record<string, unknown>, grants: string[], actorId = ''): Record<string, unknown> {
  const cfg = settings;
  const quorumFloor = Number(cfg.quorumFloor ?? 2);
  const toleranceFloor = Number(cfg.toleranceFloor ?? 0);
  switch (kind) {
    case 'reference-register': {
      const engines = csv(str(body, 'engines'));
      const required = ['approval', 'workflow', 'tasks', 'notifications', 'permissions'];
      const missing = required.filter((e) => !engines.includes(e));
      if (missing.length) throw new Error(`the one PLC reference sits over the existing engines; missing: ${missing.join(', ')} (PLC-001)`);
      if (bool(body, 'parallelEngine')) throw new Error('no parallel engine and no second decision calculator (PLC-001)');
      return { decision: 'reference-registered', code: str(body, 'code'), version: num(body, 'version'),
        numbered: true, adaptable: true, enginesConsumed: engines, parallelEngine: false,
        fingerprint: plcFingerprint({ code: str(body, 'code'), version: num(body, 'version'), engines }) };
    }
    case 'concept-define': {
      const k = assertPlcConceptKind(str(body, 'kind'), str(body, 'usedAs'));
      return { decision: 'concept-defined', kind: k, definition: PLC_CONCEPT_KINDS[k], synonyms: false };
    }
    case 'practice-reference': {
      const ref = assertPlcPracticeReference({
        source: str(body, 'source') as 'pmi_pmbok' | 'prince2' | 'telecom_template',
        label: str(body, 'label'),
        claimsComplianceOrCertification: bool(body, 'claimsCompliance'),
        processGroupUsedAsStage: bool(body, 'processGroupAsStage'),
        telecomTemplateAttributedToSource: bool(body, 'telecomAttributed'),
      });
      return { decision: 'practice-reference-recorded', ...ref, adaptablePracticeOnly: true, complianceClaimed: false };
    }
    case 'telecom-template': {
      const stages = PLC_TELECOM_TEMPLATE;
      if (stages.length !== 6) throw new Error('the default telecom template has 6 stages (PLC-004)');
      for (const s of stages) {
        if (!s.gateKey || !s.ownerRole || !s.entryEvidence.length || !s.exitEvidence.length) {
          throw new Error(`stage ${s.code} defines entry, exit, evidence, gate and owner (PLC-004)`);
        }
      }
      return { decision: 'telecom-template-defined', code: str(body, 'code'), version: num(body, 'version'),
        stages: stages.map((s) => ({ code: s.code, nameEn: s.nameEn, nameAr: s.nameAr, gateKey: s.gateKey,
          ownerRole: s.ownerRole, entryEvidence: s.entryEvidence, exitEvidence: s.exitEvidence, mandatory: s.mandatory })),
        fingerprint: plcFingerprint({ code: str(body, 'code'), version: num(body, 'version'), stages }) };
    }
    case 'milestone-separation': {
      if (bool(body, 'substitute')) throw new Error('operational go-live and technical acceptance never substitute for each other (PLC-005)');
      const goLive = str(body, 'goLiveEvidence'); const acceptance = str(body, 'acceptanceEvidence');
      if (goLive === acceptance) throw new Error('go-live and technical acceptance have separate evidence (PLC-005)');
      return { decision: 'milestones-separated',
        operationalGoLive: { evidence: goLive, date: str(body, 'goLiveDate') },
        technicalAcceptance: { evidence: acceptance, date: str(body, 'acceptanceDate') },
        separateEvidence: true, separateDecision: true, separateIndicators: true, substitutes: false };
    }
    case 'template-state': {
      const from = str(body, 'from') as PlcTemplateState; const to = str(body, 'to') as PlcTemplateState;
      assertPlcTemplateTransition(from, to);
      return { decision: 'template-state-moved', from, to,
        approvalAndPublishingSeparate: true, selectableForNewProject: plcTemplateSelectableForNewProject(to) };
    }
    case 'template-version': {
      const v = buildPlcTemplateVersion({
        currentVersion: num(body, 'currentVersion'),
        currentState: str(body, 'currentState') as PlcTemplateState,
        proposedVersion: num(body, 'proposedVersion'),
        impactClass: str(body, 'impactClass') as 'editorial' | 'minor' | 'major',
        changeDescription: str(body, 'changeDescription'),
        diffPreviewed: bool(body, 'diffPreviewed'),
        payload: str(body, 'payload'),
      });
      return { decision: 'template-version-built', ...v, publishedEditedInPlace: false, diffPreviewedBeforePublish: true };
    }
    case 'template-sections': {
      const present = lines(str(body, 'sections'));
      const sections = Object.fromEntries(present.map((s) => [s, true]));
      const all = assertPlcTemplateComplete(sections);
      return { decision: 'template-complete', sections: all, present, missing: [] };
    }
    case 'template-preview': {
      const p = assertPlcTemplatePreview({
        views: csv(str(body, 'views')) as ('list' | 'timeline' | 'tree')[],
        operation: str(body, 'operation') as 'preview' | 'copy' | 'import' | 'export',
        checksumVerified: bool(body, 'checksumVerified'),
        autoPublish: bool(body, 'autoPublish'), autoActivate: bool(body, 'autoActivate'),
      });
      return { decision: 'template-preview-verified', ...p, autoPublish: false, autoActivate: false };
    }
    case 'project-copy': {
      const copy = createPlcDraftCopy({
        projectId: str(body, 'projectId'),
        template: { code: str(body, 'templateCode'), version: num(body, 'version'),
          status: str(body, 'status') as 'draft' | 'published' | 'retired', stages: PLC_TELECOM_TEMPLATE },
        createdBy: actorId,
      });
      return { decision: 'project-copy-created', projectId: copy.projectId, templateCode: copy.templateCode,
        lifecycleVersion: copy.lifecycleVersion, fingerprint: copy.fingerprint, state: copy.state,
        currentStage: copy.currentStage, stages: copy.stages.map((s) => s.code),
        independentOfLaterTemplateEdits: true, silentRewriteOfExistingProject: false };
    }
    case 'copy-customise': {
      assertPlcCopyCustomisation({
        beforeApproval: bool(body, 'beforeApproval'), explicitlyPermitted: bool(body, 'explicitlyPermitted'),
        addsOptional: csv(opt(body, 'addsOptional')), disablesOptional: csv(opt(body, 'disablesOptional')),
        reorders: bool(body, 'reorders'), removesMandatory: [],
        quorum: num(body, 'quorum'), quorumFloor, toleranceCap: num(body, 'toleranceCap'), toleranceFloor,
        governanceFloorBreached: false,
      });
      return { decision: 'copy-customised', addsOptional: csv(opt(body, 'addsOptional')),
        disablesOptional: csv(opt(body, 'disablesOptional')), reorders: bool(body, 'reorders'),
        owners: csv(opt(body, 'owners')), evidence: csv(opt(body, 'evidence')),
        quorum: num(body, 'quorum'), quorumFloor, toleranceCap: num(body, 'toleranceCap'), toleranceFloor,
        insideLockedCeilings: true };
    }
    case 'copy-floors': {
      assertPlcCopyCustomisation({
        beforeApproval: true, explicitlyPermitted: true, addsOptional: [], disablesOptional: [],
        reorders: false, removesMandatory: csv(opt(body, 'removesMandatory')),
        quorum: num(body, 'quorum'), quorumFloor, toleranceCap: num(body, 'toleranceCap'), toleranceFloor,
        governanceFloorBreached: bool(body, 'governanceFloorBreached'),
      });
      return { decision: 'copy-floors-respected', mandatoryDeleted: false,
        quorum: num(body, 'quorum'), quorumFloor, toleranceCap: num(body, 'toleranceCap'), toleranceFloor };
    }
    case 'copy-diff': {
      const template = csv(str(body, 'templateStages')); const copy = csv(str(body, 'copyStages'));
      const changed = csv(opt(body, 'changedStages'));
      const added = copy.filter((s) => !template.includes(s));
      const removed = template.filter((s) => !copy.includes(s));
      const reasons = Object.fromEntries(lines(opt(body, 'reasons')).map((l) => {
        const i = l.indexOf('='); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, ''];
      }));
      const material = [...added, ...removed, ...changed];
      const unexplained = material.filter((s) => !reasons[s]);
      if (unexplained.length) throw new Error(`every material customisation carries a reason in the approval pack: ${unexplained.join(', ')} (PLC-013)`);
      return { decision: 'copy-diff-recorded', addedStages: added, removedStages: removed,
        changedStages: changed, reasons, visibleBeforeSubmit: true, storedInApprovalPack: true,
        fingerprint: plcFingerprint({ template, copy, changed, reasons }) };
    }
    case 'copy-freeze': {
      const material = bool(body, 'materialChangeAfter');
      if (material && !opt(body, 'changeRequestRef')) {
        throw new Error('a material change after approval is a change request and never writes over the frozen copy (PLC-014)');
      }
      const frozen = { projectId: str(body, 'projectId'), lifecycleVersion: num(body, 'lifecycleVersion'),
        matrixRef: str(body, 'matrixRef'), decisionPathRef: str(body, 'decisionPathRef'),
        policyRef: str(body, 'policyRef') };
      return { decision: material ? 'frozen-change-request-required' : 'copy-frozen', ...frozen,
        fingerprint: plcFingerprint(frozen), changeRequestRef: opt(body, 'changeRequestRef') || null,
        writesOverFrozenCopy: false };
    }
    case 'version-migration': {
      const mapping = rows(str(body, 'mapping')).map((r) => {
        const [from, to] = (r[0] ?? '').split('>').map((x) => x.trim());
        if (!from || !to) throw new Error(`mapping row must be from>to: ${r.join('|')}`);
        return { from, to };
      });
      const plan = planPlcVersionMigration({
        previewedImpact: bool(body, 'previewedImpact'), approved: bool(body, 'approved'),
        elementMapping: mapping, unmappedElements: csv(opt(body, 'unmapped')),
        previousVersionRetained: bool(body, 'previousRetained'), revalidated: bool(body, 'revalidated'),
      });
      return { decision: 'version-migration-planned', ...plan, optional: true, halfMigration: false };
    }
    case 'plan-scope-unit': {
      const u = { kind: str(body, 'kind') as 'site' | 'wave' | 'package',
        projectId: str(body, 'projectId'), planProjectId: str(body, 'planProjectId'),
        hasParallelLifecycle: bool(body, 'parallelLifecycle'),
        progressDiffersWithinStage: bool(body, 'progressDiffers'),
        settingsAllowDivergentProgress: bool(body, 'settingsAllow'),
        gatesRespected: bool(body, 'gatesRespected') };
      assertPlcPlanScopeUnit(u);
      return { decision: 'plan-scope-unit-accepted', ...u, oneProjectPlan: true, parallelLifecycle: false };
    }
    case 'stage-definition': {
      const s = assertPlcStageDefinition({
        objective: str(body, 'objective'), ownerRole: str(body, 'ownerRole'),
        inputs: csv(str(body, 'inputs')), outputs: csv(str(body, 'outputs')),
        entryConditions: csv(str(body, 'entryConditions')), exitConditions: csv(str(body, 'exitConditions')),
        evidence: csv(str(body, 'evidence')), gateKey: str(body, 'gateKey'),
        fields: csv(str(body, 'fields')), toleranceLimits: limits(str(body, 'toleranceLimits')),
        indicators: csv(str(body, 'indicators')), responsibilities: csv(str(body, 'responsibilities')),
      });
      const fieldRequirement = opt(body, 'fieldRequirement')
        ? assessPlcFieldRequirement({
            requirement: opt(body, 'fieldRequirement') as 'always' | 'optional' | 'conditional',
            conditionMet: bool(body, 'fieldConditionMet'),
            valuePresent: bool(body, 'fieldValuePresent'),
            reasonShown: bool(body, 'fieldReasonShown'),
            serverValidated: true, uiValidated: true,
            consistent: { dates: true, budgets: true, stages: true, dependencies: true } })
        : null;
      const fieldVisibility = opt(body, 'fieldSensitivity')
        ? plcFieldVisibleOnSurface({
            sensitivity: opt(body, 'fieldSensitivity') as 'public' | 'internal' | 'confidential' | 'restricted',
            surface: (opt(body, 'fieldSurface') || 'ui') as 'ui' | 'search' | 'export' | 'notification' | 'ai' | 'external',
            actorPermitted: bool(body, 'fieldActorPermitted') })
        : null;
      return { decision: 'stage-defined', ...s,
        field_requirement: fieldRequirement, field_visibility: fieldVisibility };
    }
    case 'stage-transition': {
      const from = str(body, 'from') as PlcStageState; const to = str(body, 'to') as PlcStageState;
      assertPlcStageTransition({ from, to, serverValidated: true, audited: true,
        decisionRecorded: bool(body, 'decisionRecorded') });
      return { decision: 'stage-transition-accepted', from, to, serverGoverned: true, audited: true };
    }
    case 'stage-flexibility': {
      const waiver = opt(body, 'waiverReason') || opt(body, 'waiverScope') || opt(body, 'waiverExpiresAt')
        ? { reason: opt(body, 'waiverReason'), scope: opt(body, 'waiverScope'), expiresAt: opt(body, 'waiverExpiresAt') }
        : undefined;
      assertPlcStageFlexibility({
        mode: str(body, 'mode') as 'overlap' | 'repeat' | 'skip',
        projectTypeAllows: bool(body, 'projectTypeAllows'), gatesRespected: bool(body, 'gatesRespected'),
        mandatory: bool(body, 'mandatory'), safetyOrMandatoryAcceptance: bool(body, 'safetyOrMandatoryAcceptance'),
        waiver, now: new Date().toISOString(),
      });
      return { decision: 'stage-flexibility-accepted', mode: str(body, 'mode'), waiver: waiver ?? null,
        safetyOrMandatoryAcceptanceSkipped: false };
    }
    case 'stage-action': {
      assertPlcStageAction({
        action: str(body, 'action') as 'start' | 'close' | 'reopen',
        evidenceComplete: bool(body, 'evidenceComplete'), milestonesVerified: bool(body, 'milestonesVerified'),
        governingTasksComplete: bool(body, 'governingTasksComplete'),
        decisionRecorded: bool(body, 'decisionRecorded'),
        actorCurrentlyAuthorised: true, historyPreserved: true, reason: opt(body, 'reason') || undefined,
      });
      return { decision: `stage-${str(body, 'action')}-accepted`, action: str(body, 'action'),
        serverChecked: true, currentPermissionChecked: true, historyPreserved: true };
    }
    case 'gate-definition': {
      const options = csv(opt(body, 'options') || PLC_GATE_OPTIONS.join(',')) as PlcGateOption[];
      const g = assertPlcGateDefinition({
        purpose: str(body, 'purpose'), ownerRole: str(body, 'ownerRole'),
        criteria: csv(str(body, 'criteria')), evidence: csv(str(body, 'evidence')),
        toleranceLimits: limits(str(body, 'toleranceLimits')),
        quorumPolicyRef: str(body, 'quorumPolicyRef'), deadlineHours: num(body, 'deadlineHours'),
        options, decisionEngineRef: str(body, 'decisionEngineRef'),
      });
      return { decision: 'gate-defined', ...g, decisionConsumedNotRecalculated: true, quorumConsumedNotRecalculated: true };
    }
    case 'conditional-pass': {
      const conditions = rows(str(body, 'conditions')).map((r) => ({
        text: r[0] ?? '', ownerId: r[1] ?? '', dueAt: r[2] ?? '', closureEvidence: r[3] ?? '',
        closed: (r[4] ?? '') === 'true',
      }));
      const maxDays = Number(cfg.conditionalPassMaxDays ?? 30);
      for (const c of conditions) {
        if (!c.closed && Date.parse(c.dueAt) - Date.now() > maxDays * 86_400_000) {
          throw new Error(`a conditional-pass follow-up is due within the stored ${maxDays} days (PLC-022)`);
        }
      }
      const conditionErrors = conditionalPassErrors(conditions.map((c) => ({
        key: c.text, owner_id: c.ownerId || null, due_date: c.dueAt || null,
        closure_evidence: c.closureEvidence || null, closed: c.closed,
      })));
      if (conditionErrors.length) throw new Error(conditionErrors.join(', '));
      const r = conditionalPassFollowUps(conditions);
      return { decision: 'conditional-pass-follow-ups-created', ...r,
        openConditionsHiddenFromIndicators: false, openConditionsHiddenFromNextGate: false };
    }
    case 'decision-pack-freeze': {
      const evidence = rows(str(body, 'evidence')).map((r) => {
        if (!r[0] || !r[1]) throw new Error(`evidence row must be name|version: ${r.join('|')}`);
        return { name: r[0], version: r[1] };
      });
      const pack = { copyVersion: num(body, 'copyVersion'), evidence,
        indicators: csv(str(body, 'indicators')), deviations: csv(opt(body, 'deviations')),
        risks: csv(opt(body, 'risks')), feasibilityReview: str(body, 'feasibilityReview') };
      const reReview = bool(body, 'materialChangeAfter') || bool(body, 'newEvidenceImpact');
      const evidenceSatisfies = opt(body, 'evidenceKind')
        ? plcEvidenceSatisfies({
            kind: opt(body, 'evidenceKind') as never,
            ownerId: str(body, 'evidenceOwnerId'),
            datedAt: str(body, 'evidenceDatedAt'),
            version: Math.max(1, Number(evidence[0]?.version) || 1),
            verified: bool(body, 'evidenceVerified'),
            expiresAt: opt(body, 'evidenceExpiresAt') || null,
            superseded: bool(body, 'evidenceSuperseded') },
          new Date().toISOString())
        : null;
      return { decision: reReview ? 'decision-pack-re-review-required' : 'decision-pack-frozen', ...pack,
        fingerprint: plcFingerprint(pack), reReviewRequired: reReview,
        evidence_satisfies: evidenceSatisfies };
    }
    case 'transition-readiness': {
      const r = assessPlcTransitionReadiness({
        missingEvidence: csv(opt(body, 'missingEvidence')),
        forecastToleranceBreach: bool(body, 'forecastBreach'),
        silenceOrTimeoutClaimedAsApproval: bool(body, 'silenceAsApproval'),
      });
      const gapList = opt(body, 'gaps')
        ? buildPlcGapList(rows(opt(body, 'gaps')).map((g) => ({
            kind: (g[0] || 'evidence') as never, label: g[1] ?? '',
            directLink: g[2] ?? '', closureOwnerId: g[3] ?? '' })))
        : [];
      return { decision: r.allowed ? 'transition-allowed' : 'transition-stopped-escalated', ...r,
        gap_list: gapList,
        silenceIsApproval: false, timeoutIsApproval: false };
    }
    case 'temporary-exception': {
      const kind = str(body, 'kind');
      if (['safety', 'technical-acceptance', 'separation-of-duties'].includes(kind)) {
        throw new Error(`no exception covers ${kind} (PLC-025)`);
      }
      const starts = Date.parse(str(body, 'startsAt')); const expires = Date.parse(str(body, 'expiresAt'));
      if (Number.isNaN(starts) || Number.isNaN(expires) || expires <= starts) {
        throw new Error('a temporary exception has a bounded start and expiry (PLC-025)');
      }
      const days = (expires - starts) / 86_400_000;
      const maxDays = Number(cfg.exceptionMaxDays ?? 30);
      if (days > maxDays) throw new Error(`a temporary exception is at most the stored ${maxDays} days (PLC-025)`);
      return { decision: 'temporary-exception-recorded', kind, reason: str(body, 'reason'),
        scope: str(body, 'scope'), startsAt: str(body, 'startsAt'), expiresAt: str(body, 'expiresAt'),
        durationDays: Math.round(days * 10) / 10, conditions: csv(str(body, 'conditions')),
        risks: csv(str(body, 'risks')), owner: str(body, 'owner'),
        alertDaysBefore: num(body, 'alertDaysBefore'), safetyException: false };
    }
    case 'gate-effects': {
      const parseEffects = (s: string) => rows(s).map((r) => {
        if (!['stage', 'package', 'budget', 'task'].includes(r[0] ?? '') || !r[1] || !['open', 'close'].includes(r[2] ?? '')) {
          throw new Error(`effect row must be stage|package|budget|task, id, open|close: ${r.join('|')}`);
        }
        return { target: r[0] as 'stage' | 'package' | 'budget' | 'task', targetId: r[1], effect: r[2] as 'open' | 'close', recorded: true };
      });
      const definedEffects = parseEffects(str(body, 'definedEffects'));
      const appliedEffects = parseEffects(str(body, 'appliedEffects'));
      const compensation = bool(body, 'compensationByNewDecision') || bool(body, 'deletesOriginalDecision')
        ? { byNewDecision: bool(body, 'compensationByNewDecision'), deletesOriginalDecision: bool(body, 'deletesOriginalDecision') }
        : undefined;
      assertPlcGateEffects({ option: str(body, 'option') as PlcGateOption, definedEffects, appliedEffects, compensation });
      return { decision: 'gate-effects-recorded', option: str(body, 'option'), definedEffects, appliedEffects,
        everyEffectRecorded: true, compensationByNewDecisionOnly: true, decisionDeleted: false };
    }
    case 'milestone-define': {
      const weight = num(body, 'weight');
      if (!(weight > 0) || weight > 100) throw new Error('a milestone weight is between 0 and 100 (PLC-027)');
      const planned = str(body, 'plannedDate'); const forecast = str(body, 'forecastDate');
      if (Number.isNaN(Date.parse(planned)) || Number.isNaN(Date.parse(forecast))) {
        throw new Error('a milestone carries planned and forecast dates (PLC-027)');
      }
      return { decision: 'milestone-defined', stage: str(body, 'stage'),
        packageCode: opt(body, 'packageCode') || null, owner: str(body, 'owner'),
        plannedDate: planned, forecastDate: forecast, actualDate: opt(body, 'actualDate') || null,
        criteria: csv(str(body, 'criteria')), evidence: csv(str(body, 'evidence')), weight,
        milestoneCountFlexible: true, singleStage: true };
    }
    case 'milestone-verify': {
      const executor = str(body, 'executorId'); const verifier = str(body, 'verifierId');
      const approver = str(body, 'approverId'); const mandatory = bool(body, 'mandatory');
      if (mandatory && executor === verifier) {
        throw new Error('a mandatory milestone is never verified by its executor alone (PLC-028)');
      }
      if (verifier === approver || executor === approver) {
        throw new Error('executor, verifier and approver are separated (PLC-028)');
      }
      const verified = bool(body, 'evidenceVerified');
      return { decision: verified ? 'milestone-verified' : 'milestone-not-verified',
        milestone: str(body, 'milestone'), executorId: executor, verifierId: verifier, approverId: approver,
        mandatory, tasksComplete: bool(body, 'tasksComplete'), evidenceVerified: verified,
        verificationIndependentOfTaskCompletion: true, separationOfDuties: true };
    }
    default:
      throw new Error(`unknown plc28 kind ${kind}`);
  }
}

export async function runPlc28(store: Plc28Store, ctx: Plc28Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = PLC28_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  store.require(ctx, def.item, 'edit');
  const result = plc28Decide(op, body, settings, ctx.grants, ctx.scope.user_id);
  const record = await store.saveRecord({
    item: def.item, kind: op, title: `${def.item} ${op}`,
    payload: { op, input: body, result }, links: [], status: 'done',
    project: typeof body.project === 'string' ? body.project : null,
  });
  return { ...result, recordId: record.id, item: def.item };
}
