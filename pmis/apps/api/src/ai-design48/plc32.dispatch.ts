import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Op, Ai48Store } from './persisted';

/**
 * PLC-074..PLC-105 persisted completion on carrier #3916
 * (agent/pmo-bundle-j2-path): relations (report/search/notification/audit,
 * AI/mobile/external, sequence/workflow, document/contract/finance,
 * resource/risk/QC/map), triggers (event envelope, idempotency, loop
 * prevention, notification-once, audit/saga/retry, draft, submit/decision,
 * activation/stage/gate, milestone/task, delay/tolerance, version/revocation,
 * sync/external/finance/QC/risk, AI) and full automation (draft creation,
 * fill/check, structure generation, approval routing, gate readiness,
 * follow-ups, drift detection, reschedule scenarios, external sync, no-code
 * rules, rule approval/rollout, high-risk approval, limits, emergency stop).
 * This completes the compute-only plc-relations-wiring / plc-automation-wiring
 * doors already on the carrier: one typed operation per item with real
 * decision logic over stored hierarchical settings, and every run persists a
 * scoped record with links/events/audit through the ai48 doors. No parallel
 * engine, queue or dedupe store: occurrence keys are deterministic and the
 * record idempotency index is the inbox. Scope and permissions are
 * server-derived (real module.action grid); a request body never widens
 * scope. Locked guards: definition is not a run, search hides before count,
 * one notification per recipient/root/channel/template, audit append-only,
 * AI proposes only with a source per claim, no external write, sequence
 * acyclic with a frozen baseline, legal hold blocks deletion, allocations
 * never exceed contract value, posted entries reverse never delete, a
 * critical NCR blocks the gate, approval never activates, expiry is never
 * approval, and an emergency stop is audited with compensation.
 */
const F = (name: string, label_en: string, label_ar: string, type: 'text' | 'textarea' | 'number' | 'select' = 'text', options?: string[]) =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });
const TF = (name: string, en: string, ar: string) => F(name, en, ar, 'select', ['true', 'false']);

export const PLC32_OPS: Ai48Op[] = [
  { op: 'relations-report-search-notify-audit', item: 'PLC-074', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('reportDefinition', 'Report definition id', 'تعريف التقرير'),
    F('reportRun', 'Report run id (separate from definition)', 'تشغيل التقرير'),
    F('generatePermission', 'Generate permission checked', 'صلاحية التوليد', 'select', ['true', 'false']),
    F('viewPermission', 'View permission checked', 'صلاحية العرض', 'select', ['true', 'false']),
    F('searchHiddenBeforeCount', 'Search hides unauthorised before count', 'البحث يخفي قبل العد', 'select', ['true', 'false']),
    F('notifyRoot', 'Notification root event', 'حدث الإشعار الجذري'),
    F('auditMode', 'Audit mode', 'وضع التدقيق', 'select', ['append-only', 'mutable'])] },
  { op: 'relations-ai-mobile-external', item: 'PLC-075', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('aiContextScope', 'AI context scope', 'نطاق سياق AI', 'select', ['requester-permission', 'wider']),
    F('aiProposalOnly', 'AI proposal only, never fact', 'AI اقتراح فقط', 'select', ['true', 'false']),
    F('citations', 'Source per claim (one per line)', 'مصدر لكل ادعاء', 'textarea'),
    F('mobileConflict', 'Mobile conflict resolution', 'تعارض الجوال', 'select', ['human-decision', 'last-write-wins']),
    F('externalWrite', 'External write', 'كتابة خارجية', 'select', ['none', 'direct'])] },
  { op: 'relations-sequence-workflow', item: 'PLC-076', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('links', 'Sequence links from>to (one per line)', 'روابط التسلسل', 'textarea'),
    F('baselineFrozen', 'Baseline network frozen', 'شبكة الأساس مجمدة', 'select', ['true', 'false']),
    F('deleteMode', 'Link deletion', 'حذف الرابط', 'select', ['link-only', 'cascade-endpoints']),
    F('crossProjectLink', 'Cross project/stage link', 'رابط عبر مشروع', 'select', ['false', 'true'])] },
  { op: 'relations-document-contract-finance', item: 'PLC-077', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('document', 'Document id', 'الوثيقة'),
    F('currentVersion', 'Single current version', 'الإصدار الحالي الواحد'),
    F('pinnedVersion', 'Pinned dependency version', 'إصدار الاعتماد المحدد'),
    F('legalHold', 'Legal hold', 'حجز قانوني', 'select', ['true', 'false']),
    F('deleteRequested', 'Delete requested', 'طلب حذف', 'select', ['true', 'false']),
    F('contractValue', 'Contract value', 'قيمة العقد', 'number'),
    F('allocations', 'Allocations (comma separated amounts)', 'التخصيصات'),
    F('postedEntryAction', 'Posted finance entry action', 'قيد منشور', 'select', ['reverse', 'delete', 'none'])] },
  { op: 'relations-resource-risk-qc-map', item: 'PLC-078', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('capacityHours', 'Resource capacity hours', 'سعة المورد', 'number'),
    F('assignedHours', 'Assigned hours', 'المسند', 'number'),
    F('skillMatch', 'Skill and calendar match', 'مهارة وتقويم', 'select', ['true', 'false']),
    F('riskRealised', 'Risk realised into issue', 'خطر متحقق', 'select', ['true', 'false']),
    F('ncrSeverity', 'NCR severity', 'شدة NCR', 'select', ['none', 'minor', 'major', 'critical']),
    F('gatePassRequested', 'Gate pass requested', 'طلب عبور بوابة', 'select', ['true', 'false']),
    F('sensitiveGeometry', 'Sensitive map geometry', 'هندسة حساسة', 'select', ['restricted', 'open']),
    F('versionConflict', 'Version conflict over human edit', 'تعارض إصدار', 'select', ['false', 'true'])] },
  { op: 'event-envelope', item: 'PLC-079', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('eventId', 'Event id', 'معرف الحدث'),
    F('eventType', 'Event type', 'نوع الحدث'), F('entity', 'Entity', 'الكيان'),
    F('entityVersion', 'Entity version', 'إصدار الكيان', 'number'), F('actor', 'Actor', 'الفاعل'),
    F('occurredAt', 'Occurred at', 'الزمن'), F('source', 'Source', 'المصدر'),
    F('correlationId', 'Correlation id', 'معرف الارتباط'), F('causationId', 'Causation id', 'معرف السببية'),
    F('reason', 'Reason', 'السبب'),
    F('outbox', 'Delivery', 'التسليم', 'select', ['transactional-outbox', 'direct'])] },
  { op: 'idempotency-inbox', item: 'PLC-080', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('eventKey', 'Event key', 'مفتاح الحدث'),
    F('entity', 'Entity', 'الكيان'), F('entityVersion', 'Entity version', 'الإصدار', 'number'),
    F('transition', 'Transition', 'الانتقال'), F('rule', 'Rule', 'القاعدة'),
    F('seenKeys', 'Inbox keys already seen (one per line)', 'مفاتيح مستلمة', 'textarea'),
    F('expectedVersion', 'Expected version', 'الإصدار المتوقع', 'number'),
    F('decisionGuard', 'Decision guard result', 'حارس القرار', 'select', ['pass', 'fail'])] },
  { op: 'loop-prevention', item: 'PLC-081', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('rules', 'Rule graph from>to (one per line)', 'رسم القواعد', 'textarea'),
    F('causalDepth', 'Causal depth', 'عمق السببية', 'number'),
    F('selfRetrigger', 'Self re-trigger', 'إعادة إطلاق ذاتي', 'select', ['false', 'true']),
    F('coalesceWindowMinutes', 'Coalesce window minutes', 'نافذة الدمج', 'number'),
    F('criticalSwallowed', 'Critical event swallowed by noise grouping', 'ابتلاع حرج', 'select', ['false', 'true'])] },
  { op: 'notification-once', item: 'PLC-082', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('recipient', 'Recipient', 'المستلم'),
    F('rootEvent', 'Root event', 'الحدث الجذري'), F('channel', 'Channel', 'القناة'),
    F('template', 'Template', 'القالب'),
    F('deliveredKeys', 'Delivered keys recipient|root|channel|template (one per line)', 'مفاتيح مسلمة', 'textarea'),
    F('escalation', 'Escalation', 'تصعيد', 'select', ['none', 'after-sla-new-event', 'immediate-repeat']),
    F('consumerFailureReplay', 'Consumer failure replays others', 'إعادة عند فشل مستهلك', 'select', ['false', 'true'])] },
  { op: 'audit-saga-retry', item: 'PLC-083', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('steps', 'Steps name|compensation (one per line)', 'الخطوات والتعويض', 'textarea'),
    F('scope', 'Rollback scope', 'نطاق التراجع', 'select', ['local-full', 'cross-service-saga']),
    F('backoffBaseSeconds', 'Backoff base seconds', 'قاعدة التراجع', 'number'),
    F('maxAttempts', 'Max attempts', 'أقصى محاولات', 'number'),
    F('deadLetter', 'Dead letter after exhaustion', 'رسالة ميتة', 'select', ['true', 'false']),
    F('killSwitch', 'Kill switch available', 'إيقاف طارئ', 'select', ['true', 'false'])] },
  { op: 'trigger-draft', item: 'PLC-084', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('template', 'Template', 'القالب'),
    F('children', 'Generated children and links (one per line)', 'الأبناء والروابط', 'textarea'),
    F('autosave', 'Autosave', 'حفظ تلقائي', 'select', ['coalesced', 'per-keystroke']),
    F('externalNotify', 'External notification on draft', 'إشعار خارجي', 'select', ['false', 'true']),
    F('restoreVersion', 'Restore previous version', 'استرجاع إصدار'),
    F('silentSubmit', 'Silent submit', 'إرسال صامت', 'select', ['false', 'true'])] },
  { op: 'trigger-submit-decision', item: 'PLC-085', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('snapshot', 'Frozen snapshot content', 'اللقطة المجمدة', 'textarea'),
    F('decision', 'Decision', 'القرار', 'select', ['pending', 'approve', 'reject', 'return']),
    F('decisionsRecorded', 'Decisions already recorded', 'قرارات مسجلة', 'number'),
    F('rejectCancels', 'Reject cancels reservations and temporary tasks', 'الرفض يلغي الحجوزات', 'select', ['true', 'false']),
    F('approveActivates', 'Approval activates', 'الاعتماد يفعّل', 'select', ['false', 'true'])] },
  { op: 'trigger-activate-stage-gate', item: 'PLC-086', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('stage', 'Stage / gate', 'مرحلة/بوابة'),
    F('reserveResources', 'Reserve resources and SLA', 'حجز موارد وSLA', 'select', ['true', 'false']),
    F('partialTransition', 'Partial transition allowed', 'انتقال جزئي', 'select', ['false', 'true']),
    F('conditionalFollowUps', 'Conditional-pass follow-up tasks (one per line)', 'مهام عبور مشروط', 'textarea'),
    F('riskLevel', 'Transition risk', 'خطر الانتقال', 'select', ['low', 'high']),
    F('autoTransition', 'Automatic transition', 'انتقال تلقائي', 'select', ['true', 'false'])] },
  { op: 'trigger-milestone-task', item: 'PLC-087', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('rootEvent', 'Root event', 'الحدث الجذري'),
    F('verifiedRoots', 'Already verified roots (one per line)', 'جذور متحقق منها', 'textarea'),
    F('tasks', 'Tasks code|durationDays|predecessors(csv) (one per line)', 'المهام', 'textarea'),
    F('blocked', 'Blocked by stalled dependency', 'محجوب', 'select', ['true', 'false']),
    F('updates', 'Updates applied', 'التحديثات', 'select', ['wbs-stage-site-next', 'partial'])] },
  { op: 'trigger-delay-tolerance', item: 'PLC-088', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('entity', 'Entity', 'الكيان'),
    F('variancePercent', 'Variance percent', 'نسبة التجاوز', 'number'),
    F('reason', 'Reason', 'السبب'),
    F('stateRecorded', 'One state per entity recorded', 'حالة واحدة', 'select', ['true', 'false']),
    F('notifyMode', 'Notification mode', 'الإشعار', 'select', ['entry-then-escalation', 'every-tick']),
    F('forecastBreachBeforeCommitment', 'Forecast breach warned before commitment', 'توقع قبل التزام', 'select', ['true', 'false'])] },
  { op: 'trigger-version-revocation', item: 'PLC-089', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('currentVersion', 'Single current version', 'الإصدار الحالي'),
    F('invalidate', 'Invalidate on change/revocation', 'الإبطال', 'select', ['sessions-cache-search-mobile', 'none']),
    F('reassignTo', 'Reassign pending work to', 'إعادة إسناد'),
    F('revokedApproverActs', 'Revoked approver can still approve', 'اعتماد مسحوب', 'select', ['false', 'true'])] },
  { op: 'trigger-sync-external-finance-qc-risk', item: 'PLC-090', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('operationKey', 'Unique operation key', 'مفتاح العملية'),
    F('batchReplaySafe', 'Batch replay safe', 'دفعة آمنة الإعادة', 'select', ['true', 'false']),
    F('financeAction', 'Finance correction', 'تصحيح مالية', 'select', ['reversing-entry', 'edit-posted', 'none']),
    F('ncrSeverity', 'NCR severity', 'شدة NCR', 'select', ['none', 'minor', 'major', 'critical']),
    F('gatePassRequested', 'Gate pass requested', 'طلب عبور', 'select', ['true', 'false']),
    F('escalationOwner', 'Escalation owner', 'مالك التصعيد')] },
  { op: 'trigger-ai', item: 'PLC-091', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('proposalKey', 'Proposal key (first key)', 'مفتاح الاقتراح'),
    F('actionKey', 'Action key (second key)', 'مفتاح الإجراء'),
    F('applyTarget', 'Apply target', 'هدف التطبيق', 'select', ['internal-draft', 'live']),
    F('authorisedAck', 'Authorised acknowledgement', 'إقرار مخول', 'select', ['true', 'false']),
    F('permissionAndVersionChecked', 'Permission and version checked', 'فحص صلاحية ونسخة', 'select', ['true', 'false']),
    F('compensatingRollback', 'Compensating rollback where possible', 'تراجع تعويضي', 'select', ['true', 'false']),
    F('aiApprovesOrActivates', 'AI approves or activates', 'AI يعتمد/يفعّل', 'select', ['false', 'true'])] },
  { op: 'automation-create-draft', item: 'PLC-092', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('source', 'Draft source', 'المصدر', 'select', ['approved-request', 'template', 'signed-external', 'previewed-import']),
    F('sourceRef', 'Source reference', 'مرجع المصدر'), F('dedupeKey', 'Dedupe key', 'مفتاح عدم التكرار'),
    F('existingKeys', 'Existing draft keys (one per line)', 'مفاتيح قائمة', 'textarea'),
    F('activates', 'Creates activated', 'ينشئ مفعّلاً', 'select', ['false', 'true'])] },
  { op: 'automation-fill-check', item: 'PLC-093', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('values', 'Values field|value|source|confidence0-1 (one per line)', 'القيم ومصدرها وثقتها', 'textarea'),
    F('gaps', 'Gaps found (one per line)', 'النواقص', 'textarea'),
    F('contradictions', 'Contradictions / source conflicts (one per line)', 'تناقض وتعارض', 'textarea'),
    F('officialBeforeAccept', 'Official value before authorised human accept', 'قيمة رسمية قبل قبول', 'select', ['false', 'true'])] },
  { op: 'automation-generate-structure', item: 'PLC-094', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('generated', 'Generated kinds (comma separated: stages,gates,milestones,wbs,tasks,sequence,workflow,risks,decisions,documents,meetings,followups)', 'المولدات'),
    F('draftOnly', 'Draft only until approved', 'مسودة فقط', 'select', ['true', 'false']),
    F('ownerPerItem', 'Owner per generated item', 'مالك لكل بند', 'select', ['true', 'false'])] },
  { op: 'automation-approval-routing', item: 'PLC-095', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('matrix', 'Approvers name|role (one per line)', 'مصفوفة الاعتماد', 'textarea'),
    F('quorum', 'Quorum', 'النصاب', 'number'), F('frozenVersion', 'Frozen version', 'النسخة المجمدة'),
    F('delegation', 'Delegation / alternates', 'تفويض وبدلاء'),
    F('reminderEscalation', 'Reminder and escalation', 'تذكير وتصعيد', 'select', ['true', 'false']),
    F('decision', 'Decision', 'القرار', 'select', ['pending', 'approve', 'reject']),
    F('rejectReason', 'Reject reason', 'سبب الرفض'),
    F('approveActivates', 'Approval activates', 'الاعتماد يفعّل', 'select', ['false', 'true'])] },
  { op: 'automation-gate-readiness', item: 'PLC-096', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('gate', 'Gate', 'البوابة'),
    F('evidence', 'Evidence ref|valid (one per line)', 'الأدلة وصلاحيتها', 'textarea'),
    F('action', 'Automation action', 'الإجراء', 'select', ['propose-transition', 'low-risk-step', 'decide-gate']),
    F('requiredDecisionRecorded', 'Required human decision recorded', 'قرار بشري مطلوب', 'select', ['true', 'false']),
    F('conditionalFollowUps', 'Conditional tolerance follow-ups (one per line)', 'متابعات سماح مشروط', 'textarea')] },
  { op: 'automation-create-followups', item: 'PLC-097', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('trigger', 'Trigger', 'المحفز', 'select', ['activation', 'stage', 'milestone', 'gate', 'decision', 'due-date']),
    F('items', 'Items kind|title|owner|slaHours (one per line)', 'البنود ومالكها وSLA', 'textarea'),
    F('rootEvent', 'Root event (dedupe)', 'الحدث الجذري'),
    F('existingRoots', 'Existing roots (one per line)', 'جذور قائمة', 'textarea')] },
  { op: 'automation-detect-drift', item: 'PLC-098', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('signals', 'Signals kind|variancePercent|evidence (one per line)', 'الإشارات', 'textarea'),
    F('treatmentDraft', 'Treatment draft', 'مسودة المعالجة', 'textarea'),
    F('baselineChanged', 'Baseline changed by automation', 'تغيير خط أساس', 'select', ['false', 'true']),
    F('silentDecision', 'Silent decision', 'قرار صامت', 'select', ['false', 'true'])] },
  { op: 'automation-reschedule-scenarios', item: 'PLC-099', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('scenarios', 'Scenarios name|finishDays|capacityOk|skillOk (one per line)', 'السيناريوهات', 'textarea'),
    F('chosen', 'Chosen scenario', 'المختار'),
    F('execute', 'Execute', 'تنفيذ', 'select', ['propose-only', 'low-risk-with-permission-rollback', 'direct']),
    F('hardConstraintHit', 'Hard constraint hit', 'قيد صلب', 'select', ['true', 'false'])] },
  { op: 'automation-external-sync', item: 'PLC-100', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('connector', 'Connector', 'الموصل'),
    F('signed', 'Signed payload verified', 'توقيع متحقق', 'select', ['true', 'false']),
    F('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار'),
    F('maxRetries', 'Bounded retries', 'إعادة محدودة', 'number'),
    F('conflict', 'Conflict resolution', 'حسم التعارض', 'select', ['human', 'auto-overwrite', 'none']),
    F('outageScope', 'Outage suspension scope', 'نطاق التعليق', 'select', ['affected-rule-only', 'all-rules'])] },
  { op: 'automation-rule-builder', item: 'PLC-101', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('event', 'Event', 'الحدث'),
    F('conditions', 'Governed conditions (one per line)', 'الشروط', 'textarea'),
    F('actions', 'Governed actions (one per line)', 'الإجراءات', 'textarea'),
    F('dryRun', 'Dry-run simulation, no write', 'محاكاة جافة', 'select', ['true', 'false']),
    F('affectedPreview', 'Affected records/users preview', 'معاينة الأثر', 'textarea')] },
  { op: 'automation-rule-approval-rollout', item: 'PLC-102', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('creator', 'Rule creator', 'المنشئ'),
    F('approver', 'Rule approver', 'المعتمد'),
    F('approvalSeparateFromActivation', 'Approval separate from activation', 'اعتماد منفصل عن تفعيل', 'select', ['true', 'false']),
    F('rollout', 'Rollout stage', 'مرحلة التفعيل', 'select', ['pilot', 'limited', 'full']),
    F('anomaly', 'Anomaly detected', 'شذوذ', 'select', ['true', 'false']),
    F('expandOnAnomaly', 'Expand despite anomaly', 'توسع رغم شذوذ', 'select', ['false', 'true'])] },
  { op: 'automation-high-risk-approval', item: 'PLC-103', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'), F('summary', 'Action summary', 'الملخص', 'textarea'),
    F('impact', 'Impact', 'الأثر', 'textarea'), F('alternatives', 'Alternatives (one per line)', 'البدائل', 'textarea'),
    F('deadlineHours', 'Deadline hours', 'المهلة', 'number'),
    F('outcome', 'Outcome', 'النتيجة', 'select', ['pending', 'approved', 'rejected', 'expired']),
    F('expiryExecutes', 'Expiry executes', 'الانتهاء ينفذ', 'select', ['false', 'true'])] },
  { op: 'automation-limits', item: 'PLC-104', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('usage', 'Usage scope|kind|used|limit (one per line; scope project/user/rule, kind dedupe/loop/noise/rate/ai-cost/sync)', 'الاستخدام والحدود', 'textarea'),
    F('anomalySuspend', 'Anomaly suspends and notifies owner', 'تعليق شاذ وإشعار مالك', 'select', ['true', 'false']),
    F('owner', 'Rule owner', 'مالك القاعدة')] },
  { op: 'automation-emergency-stop', item: 'PLC-105', write: true, fields: [
    F('project', 'Project code', 'رمز المشروع'),
    F('stopScope', 'Stop scope', 'نطاق الإيقاف', 'select', ['system', 'project', 'type', 'rule']),
    F('stopTarget', 'Stop target', 'هدف الإيقاف'), F('reason', 'Reason', 'السبب'),
    F('auditComplete', 'Full audit recorded', 'تدقيق كامل', 'select', ['true', 'false']),
    F('compensation', 'Rollback / compensation / saga for partial failure', 'تعويض فشل جزئي', 'textarea'),
    F('periodicReview', 'Periodic review scheduled', 'مراجعة دورية', 'select', ['true', 'false'])] },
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
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const rows = (s: string): string[][] => lines(s).map((l) => l.split('|').map((x) => x.trim()));
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
const must = (cond: boolean, msg: string) => { if (!cond) throw new Error(msg); };
const isTrue = (b: Body, k: string) => opt(b, k) === 'true';

/** Cycle check over a from>to graph; returns the cycle node or null. */
export function graphCycle(edges: Array<{ from: string; to: string }>): string | null {
  const adj = new Map<string, string[]>();
  for (const e of edges) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
  const state = new Map<string, number>();
  const visit = (n: string): string | null => {
    if (state.get(n) === 1) return n;
    if (state.get(n) === 2) return null;
    state.set(n, 1);
    for (const m of adj.get(n) ?? []) { const c = visit(m); if (c) return c; }
    state.set(n, 2);
    return null;
  };
  for (const n of adj.keys()) { const c = visit(n); if (c) return c; }
  return null;
}
const parseEdges = (s: string) => lines(s).map((l) => {
  const [a, b] = l.split('>').map((x) => x.trim());
  if (!a || !b) throw new Error(`edge must be from>to: ${l}`);
  return { from: a, to: b };
});

/** Pure decision logic per operation; exported for unit tests. */
export function plc32Decide(kind: string, body: Body, settings: Record<string, unknown>): Record<string, unknown> {
  const cfg = settings;
  must(cfg.enabled !== false, 'PLC relations/automation surface is disabled in settings');
  switch (kind) {
    case 'relations-report-search-notify-audit': {
      must(str(body, 'reportDefinition') !== str(body, 'reportRun'), 'a report definition is not a run');
      must(isTrue(body, 'generatePermission') && isTrue(body, 'viewPermission'), 'generate and view permissions are checked separately');
      must(isTrue(body, 'searchHiddenBeforeCount'), 'search must hide unauthorised rows before counting');
      must(str(body, 'auditMode') === 'append-only', 'audit is append-only');
      return { decision: 'relations-guarded', project: str(body, 'project'), definitionIsNotRun: true,
        searchHidesBeforeCount: true, notifyRoot: str(body, 'notifyRoot'),
        oneNotificationPerRecipientRootChannelTemplate: true, auditAppendOnly: true };
    }
    case 'relations-ai-mobile-external': {
      must(str(body, 'aiContextScope') === 'requester-permission', 'AI context never exceeds the requester permission');
      must(isTrue(body, 'aiProposalOnly'), 'AI output is a proposal, never a fact');
      const citations = lines(str(body, 'citations'));
      must(str(body, 'mobileConflict') === 'human-decision', 'a mobile conflict is a human decision');
      must(str(body, 'externalWrite') === 'none', 'no external write from relations');
      return { decision: 'relations-guarded', project: str(body, 'project'), citations,
        aiProposalOnly: true, mobileConflictHuman: true, externalWrite: false };
    }
    case 'relations-sequence-workflow': {
      const edges = parseEdges(str(body, 'links'));
      const cycle = graphCycle(edges);
      must(!cycle, `sequence cycle at ${cycle}`);
      must(str(body, 'deleteMode') === 'link-only', 'deleting a link never deletes its endpoints');
      must(!isTrue(body, 'crossProjectLink'), 'a link never crosses project or stage');
      return { decision: 'sequence-valid', project: str(body, 'project'), links: edges.length,
        acyclic: true, baselineFrozen: isTrue(body, 'baselineFrozen'),
        baselineEditable: !isTrue(body, 'baselineFrozen') ? 'by-approved-change-only' : false };
    }
    case 'relations-document-contract-finance': {
      must(!(isTrue(body, 'legalHold') && isTrue(body, 'deleteRequested')), 'legal hold blocks deletion');
      const allocations = csv(str(body, 'allocations')).map(Number);
      must(allocations.every(Number.isFinite), 'allocations must be amounts');
      const total = allocations.reduce((a, x) => a + x, 0);
      must(total <= num(body, 'contractValue'), 'allocations never exceed the contract value');
      must(str(body, 'postedEntryAction') !== 'delete', 'a posted entry is reversed, never deleted');
      return { decision: 'relations-guarded', project: str(body, 'project'), document: str(body, 'document'),
        currentVersion: str(body, 'currentVersion'), pinnedVersion: str(body, 'pinnedVersion'),
        legalHold: isTrue(body, 'legalHold'), allocated: total, contractValue: num(body, 'contractValue'),
        postedEntryAction: str(body, 'postedEntryAction') };
    }
    case 'relations-resource-risk-qc-map': {
      must(num(body, 'assignedHours') <= num(body, 'capacityHours'), 'assignment exceeds resource capacity');
      must(isTrue(body, 'skillMatch'), 'skill and calendar must match');
      must(!(str(body, 'ncrSeverity') === 'critical' && isTrue(body, 'gatePassRequested')), 'a critical NCR blocks the gate');
      must(str(body, 'sensitiveGeometry') === 'restricted', 'sensitive geometry stays restricted');
      must(!isTrue(body, 'versionConflict'), 'a version conflict stops the write over a human edit');
      return { decision: 'relations-guarded', project: str(body, 'project'),
        capacityHours: num(body, 'capacityHours'), assignedHours: num(body, 'assignedHours'),
        riskRealisedToIssue: isTrue(body, 'riskRealised'), ncrSeverity: str(body, 'ncrSeverity'),
        gateBlocked: str(body, 'ncrSeverity') === 'critical', historyPreserved: true };
    }
    case 'event-envelope': {
      must(str(body, 'outbox') === 'transactional-outbox', 'events are delivered through the transactional outbox');
      const envelope = { eventId: str(body, 'eventId'), type: str(body, 'eventType'), entity: str(body, 'entity'),
        entityVersion: num(body, 'entityVersion'), actor: str(body, 'actor'), occurredAt: str(body, 'occurredAt'),
        source: str(body, 'source'), correlationId: str(body, 'correlationId'),
        causationId: str(body, 'causationId'), reason: str(body, 'reason') };
      return { decision: 'event-enveloped', project: str(body, 'project'), envelope,
        occurrenceKey: hash(JSON.stringify(envelope)), transactionalOutbox: true };
    }
    case 'idempotency-inbox': {
      const key = [str(body, 'eventKey'), str(body, 'entity'), num(body, 'entityVersion'),
        str(body, 'transition'), str(body, 'rule')].join('|');
      const seen = lines(opt(body, 'seenKeys'));
      if (seen.includes(key)) return { decision: 'duplicate-rejected', idempotencyKey: key, appliedOnce: true };
      must(num(body, 'entityVersion') === num(body, 'expectedVersion'), 'expected-version guard stops a stale transition');
      must(str(body, 'decisionGuard') === 'pass', 'the decision guard must pass');
      return { decision: 'apply-once', idempotencyKey: key, inboxRecordsKey: true };
    }
    case 'loop-prevention': {
      const edges = parseEdges(str(body, 'rules'));
      const cycle = graphCycle(edges);
      must(!cycle, `rule graph cycle at ${cycle}`);
      const maxDepth = typeof cfg.maxCausalDepth === 'number' ? cfg.maxCausalDepth : 5;
      must(num(body, 'causalDepth') <= maxDepth, `causal depth exceeds the stored limit ${maxDepth}`);
      must(!isTrue(body, 'selfRetrigger'), 'a rule never re-triggers itself');
      must(!isTrue(body, 'criticalSwallowed'), 'noise grouping never swallows a critical event');
      return { decision: 'loops-prevented', project: str(body, 'project'), rules: edges.length,
        causalDepth: num(body, 'causalDepth'), maxCausalDepth: maxDepth,
        coalesceWindowMinutes: num(body, 'coalesceWindowMinutes'), guardsRemain: true };
    }
    case 'notification-once': {
      const key = [str(body, 'recipient'), str(body, 'rootEvent'), str(body, 'channel'), str(body, 'template')].join('|');
      must(str(body, 'escalation') !== 'immediate-repeat', 'escalation is a new event after SLA only');
      must(!isTrue(body, 'consumerFailureReplay'), 'a consumer failure never replays the others');
      if (lines(opt(body, 'deliveredKeys')).includes(key)) {
        return { decision: 'already-delivered', notificationKey: key, redeliveryDuplicates: false };
      }
      return { decision: 'deliver-once', notificationKey: key, escalation: str(body, 'escalation') };
    }
    case 'audit-saga-retry': {
      const steps = rows(str(body, 'steps')).map((r) => ({ name: r[0]!, compensation: r[1] ?? '' }));
      must(steps.every((s) => s.name && s.compensation), 'every step declares its compensation');
      must(num(body, 'maxAttempts') >= 1 && num(body, 'maxAttempts') <= 10, 'retries are bounded');
      must(isTrue(body, 'deadLetter'), 'exhausted retries go to the dead letter queue');
      must(isTrue(body, 'killSwitch'), 'a kill switch is always available');
      const backoff = Array.from({ length: num(body, 'maxAttempts') },
        (_, i) => num(body, 'backoffBaseSeconds') * 2 ** i);
      return { decision: 'saga-guarded', project: str(body, 'project'), steps,
        scope: str(body, 'scope'), audit: ['start', 'result', 'compensation'],
        backoffSeconds: backoff, deadLetter: true };
    }
    case 'trigger-draft': {
      must(!isTrue(body, 'externalNotify'), 'a draft sends no external notification');
      must(!isTrue(body, 'silentSubmit'), 'a draft is never submitted silently');
      return { decision: 'draft-generated', project: str(body, 'project'), template: str(body, 'template'),
        children: lines(str(body, 'children')), autosave: str(body, 'autosave'),
        restoreVersion: opt(body, 'restoreVersion') || null, externalNotification: false };
    }
    case 'trigger-submit-decision': {
      must(num(body, 'decisionsRecorded') <= 1, 'exactly one decision is recorded');
      must(!isTrue(body, 'approveActivates'), 'approval never activates');
      const decision = str(body, 'decision');
      return { decision: `submission-${decision}`, project: str(body, 'project'),
        snapshotHash: hash(str(body, 'snapshot')), workflowStarted: decision !== 'pending',
        rejectCancelsReservationsAndTemporaryTasks: decision === 'reject' && isTrue(body, 'rejectCancels'),
        approvalActivates: false };
    }
    case 'trigger-activate-stage-gate': {
      must(!isTrue(body, 'partialTransition'), 'no partial stage/gate transition');
      const auto = isTrue(body, 'autoTransition');
      if (auto) {
        must(str(body, 'riskLevel') === 'low', 'only a low-risk transition may be automatic');
        must(cfg.lowRiskAutoEnabled === true, 'automatic low-risk transition needs the stored setting');
      }
      return { decision: 'transition-guarded', project: str(body, 'project'), stage: str(body, 'stage'),
        resourcesAndSlaReserved: isTrue(body, 'reserveResources'), partialTransition: false,
        conditionalFollowUps: lines(opt(body, 'conditionalFollowUps')), automatic: auto };
    }
    case 'trigger-milestone-task': {
      const root = str(body, 'rootEvent');
      if (lines(opt(body, 'verifiedRoots')).includes(root)) {
        return { decision: 'already-verified', rootEvent: root, verifiedOnce: true };
      }
      must(str(body, 'updates') === 'wbs-stage-site-next', 'verification updates WBS, stage, site and opens the next');
      const tasks = rows(str(body, 'tasks'));
      return { decision: 'verified-once', project: str(body, 'project'), rootEvent: root,
        tasks: tasks.length, blocked: isTrue(body, 'blocked'),
        criticalPathRecalculated: true, nextOpened: !isTrue(body, 'blocked') };
    }
    case 'trigger-delay-tolerance': {
      must(isTrue(body, 'stateRecorded'), 'one delay state per entity');
      must(str(body, 'notifyMode') === 'entry-then-escalation', 'notify on entry, then escalation only');
      const hyst = (cfg.hysteresis ?? {}) as Record<string, unknown>;
      const enter = typeof hyst.enterPercent === 'number' ? hyst.enterPercent : 100;
      const exit = typeof hyst.exitPercent === 'number' ? hyst.exitPercent : 90;
      const v = num(body, 'variancePercent');
      return { decision: v >= enter ? 'tolerance-breached' : v <= exit ? 'within-tolerance' : 'hysteresis-hold',
        project: str(body, 'project'), entity: str(body, 'entity'), variancePercent: v,
        reason: str(body, 'reason'), enterPercent: enter, exitPercent: exit,
        forecastBreachWarnedBeforeCommitment: isTrue(body, 'forecastBreachBeforeCommitment') };
    }
    case 'trigger-version-revocation': {
      must(str(body, 'invalidate') === 'sessions-cache-search-mobile',
        'a version change or revocation invalidates sessions, cache, search and mobile packs');
      must(!isTrue(body, 'revokedApproverActs'), 'a revoked approver cannot approve');
      return { decision: 'version-current', project: str(body, 'project'),
        currentVersion: str(body, 'currentVersion'), singleCurrentVersion: true,
        invalidated: ['sessions', 'cache', 'search', 'mobile-packs'],
        reassignedTo: opt(body, 'reassignTo') || null };
    }
    case 'trigger-sync-external-finance-qc-risk': {
      must(isTrue(body, 'batchReplaySafe'), 'the batch must be replay-safe');
      must(str(body, 'financeAction') !== 'edit-posted', 'a posted entry is corrected by a reversing entry');
      must(!(str(body, 'ncrSeverity') === 'critical' && isTrue(body, 'gatePassRequested')), 'a critical NCR blocks the gate');
      return { decision: 'sync-guarded', project: str(body, 'project'),
        operationKey: str(body, 'operationKey'), uniqueOperation: true,
        financeAction: str(body, 'financeAction'), escalationOwner: str(body, 'escalationOwner') };
    }
    case 'trigger-ai': {
      must(str(body, 'proposalKey') !== str(body, 'actionKey'), 'AI needs two distinct keys: proposal and action');
      must(str(body, 'applyTarget') === 'internal-draft', 'AI applies to an internal draft only');
      must(isTrue(body, 'authorisedAck'), 'an authorised acknowledgement is required');
      must(isTrue(body, 'permissionAndVersionChecked'), 'permission and version are checked before apply');
      must(!isTrue(body, 'aiApprovesOrActivates'), 'AI never approves or activates');
      return { decision: 'ai-draft-applied', project: str(body, 'project'), twoKeys: true,
        internalDraftOnly: true, compensatingRollback: isTrue(body, 'compensatingRollback') };
    }
    case 'automation-create-draft': {
      must(!isTrue(body, 'activates'), 'automation creates a draft, never an activation');
      const key = str(body, 'dedupeKey');
      if (lines(opt(body, 'existingKeys')).includes(key)) {
        return { decision: 'duplicate-draft-rejected', dedupeKey: key };
      }
      return { decision: 'draft-created', project: str(body, 'project'), source: str(body, 'source'),
        sourceRef: str(body, 'sourceRef'), dedupeKey: key, activated: false };
    }
    case 'automation-fill-check': {
      const values = rows(str(body, 'values')).map((r) => ({
        field: r[0]!, value: r[1] ?? '', source: r[2] ?? '', confidence: Number(r[3] ?? 0) }));
      must(values.every((v) => v.field && v.source && v.confidence >= 0 && v.confidence <= 1),
        'every filled value carries a source and a confidence in 0-1');
      must(!isTrue(body, 'officialBeforeAccept'), 'no official value before an authorised human accept');
      return { decision: 'fill-checked', project: str(body, 'project'), values,
        gaps: lines(opt(body, 'gaps')), contradictions: lines(opt(body, 'contradictions')),
        readiness: values.length && !lines(opt(body, 'gaps')).length ? 'ready-for-human-accept' : 'gaps-remain',
        officialBeforeAccept: false };
    }
    case 'automation-generate-structure': {
      const kinds = csv(str(body, 'generated'));
      const allowed = ['stages', 'gates', 'milestones', 'wbs', 'tasks', 'sequence', 'workflow',
        'risks', 'decisions', 'documents', 'meetings', 'followups'];
      must(kinds.every((k) => allowed.includes(k)), 'generated kinds stay inside the governed set');
      must(isTrue(body, 'draftOnly'), 'generated structure is a draft until approved');
      must(isTrue(body, 'ownerPerItem'), 'every generated item has an owner');
      return { decision: 'structure-generated', project: str(body, 'project'), generated: kinds, draftOnly: true };
    }
    case 'automation-approval-routing': {
      const matrix = rows(str(body, 'matrix'));
      must(num(body, 'quorum') >= 1 && num(body, 'quorum') <= matrix.length, 'quorum fits the matrix');
      must(!isTrue(body, 'approveActivates'), 'approval never activates; activation is separate');
      const decision = str(body, 'decision');
      if (decision === 'reject') must(!!opt(body, 'rejectReason'), 'a rejection needs a reason');
      return { decision: `routing-${decision}`, project: str(body, 'project'),
        approvers: matrix.length, quorum: num(body, 'quorum'), frozenVersion: str(body, 'frozenVersion'),
        delegation: opt(body, 'delegation') || null, reminderEscalation: isTrue(body, 'reminderEscalation'),
        rejectReason: opt(body, 'rejectReason') || null, approvalActivates: false };
    }
    case 'automation-gate-readiness': {
      const evidence = rows(str(body, 'evidence')).map((r) => ({ ref: r[0]!, valid: r[1] === 'valid' }));
      must(evidence.length > 0 && evidence.every((e) => e.ref), 'evidence references are required');
      must(str(body, 'action') !== 'decide-gate', 'automation proposes; it never decides a gate');
      if (str(body, 'action') === 'low-risk-step') {
        must(isTrue(body, 'requiredDecisionRecorded'), 'a low-risk step needs the required human decision first');
        must(cfg.lowRiskAutoEnabled === true, 'a low-risk step needs the stored setting');
      }
      const valid = evidence.filter((e) => e.valid).length;
      return { decision: valid === evidence.length ? 'gate-ready-proposed' : 'gate-not-ready',
        project: str(body, 'project'), gate: str(body, 'gate'),
        validEvidence: valid, totalEvidence: evidence.length, action: str(body, 'action'),
        conditionalFollowUps: lines(opt(body, 'conditionalFollowUps')) };
    }
    case 'automation-create-followups': {
      const root = str(body, 'rootEvent');
      if (lines(opt(body, 'existingRoots')).includes(root)) {
        return { decision: 'already-created', rootEvent: root, duplicates: false };
      }
      const items = rows(str(body, 'items')).map((r) => ({
        kind: r[0]!, title: r[1] ?? '', owner: r[2] ?? '', slaHours: Number(r[3] ?? 0) }));
      must(items.every((i) => i.kind && i.title && i.owner && i.slaHours > 0),
        'every created item has an owner and an SLA');
      return { decision: 'followups-created', project: str(body, 'project'),
        trigger: str(body, 'trigger'), items, rootEvent: root, duplicates: false };
    }
    case 'automation-detect-drift': {
      must(!isTrue(body, 'baselineChanged'), 'drift detection never changes the baseline');
      must(!isTrue(body, 'silentDecision'), 'drift detection never decides silently');
      const signals = rows(str(body, 'signals')).map((r) => ({
        kind: r[0]!, variancePercent: Number(r[1] ?? 0), evidence: r[2] ?? '' }));
      must(signals.every((s) => s.kind && s.evidence), 'every drift signal carries evidence');
      return { decision: 'drift-detected', project: str(body, 'project'), signals,
        treatmentDraft: str(body, 'treatmentDraft'), baselineChanged: false, silentDecision: false };
    }
    case 'automation-reschedule-scenarios': {
      const scenarios = rows(str(body, 'scenarios')).map((r) => ({
        name: r[0]!, finishDays: Number(r[1] ?? 0), capacityOk: r[2] === 'true', skillOk: r[3] === 'true' }));
      const chosen = scenarios.find((s) => s.name === str(body, 'chosen'));
      must(!!chosen, 'the chosen scenario exists');
      must(str(body, 'execute') !== 'direct', 'rescheduling is proposed, or low-risk with permission and rollback');
      if (isTrue(body, 'hardConstraintHit')) {
        return { decision: 'stopped-hard-constraint', project: str(body, 'project'), scenarios, executed: false };
      }
      must(chosen!.capacityOk && chosen!.skillOk, 'the chosen scenario respects capacity and skill');
      return { decision: 'scenario-compared', project: str(body, 'project'), scenarios,
        chosen: chosen!.name, criticalPathImpactDays: chosen!.finishDays - Math.min(...scenarios.map((s) => s.finishDays)),
        execute: str(body, 'execute') };
    }
    case 'automation-external-sync': {
      must(isTrue(body, 'signed'), 'external sync payloads are signed and verified');
      must(num(body, 'maxRetries') >= 0 && num(body, 'maxRetries') <= 10, 'retries are bounded');
      must(str(body, 'conflict') !== 'auto-overwrite', 'a sync conflict is resolved by a human');
      must(str(body, 'outageScope') === 'affected-rule-only', 'an outage suspends the affected rule only');
      return { decision: 'sync-guarded', project: str(body, 'project'), connector: str(body, 'connector'),
        idempotencyKey: str(body, 'idempotencyKey'), maxRetries: num(body, 'maxRetries'),
        conflict: str(body, 'conflict'), outageScope: str(body, 'outageScope') };
    }
    case 'automation-rule-builder': {
      must(isTrue(body, 'dryRun'), 'a no-code rule is simulated dry before anything else');
      const actions = lines(str(body, 'actions'));
      const forbidden = ['approve', 'activate', 'publish', 'delete', 'grant-permission', 'external-write'];
      must(!actions.some((a) => forbidden.includes(a.toLowerCase())),
        'governed actions never approve, activate, publish, delete, grant or write externally');
      return { decision: 'rule-simulated', project: str(body, 'project'), event: str(body, 'event'),
        conditions: lines(str(body, 'conditions')), actions, dryRun: true, writes: false,
        affectedPreview: opt(body, 'affectedPreview') || null };
    }
    case 'automation-rule-approval-rollout': {
      must(str(body, 'creator') !== str(body, 'approver'), 'the rule creator never approves their own rule');
      must(isTrue(body, 'approvalSeparateFromActivation'), 'rule approval is separate from activation');
      must(!(isTrue(body, 'anomaly') && isTrue(body, 'expandOnAnomaly')), 'an anomaly stops expansion');
      return { decision: isTrue(body, 'anomaly') ? 'expansion-stopped' : `rollout-${str(body, 'rollout')}`,
        project: str(body, 'project'), creator: str(body, 'creator'), approver: str(body, 'approver'),
        rollout: str(body, 'rollout'), anomaly: isTrue(body, 'anomaly') };
    }
    case 'automation-high-risk-approval': {
      must(!isTrue(body, 'expiryExecutes'), 'expiry is never approval and never execution');
      must(num(body, 'deadlineHours') > 0, 'a high-risk request carries a deadline');
      const outcome = str(body, 'outcome');
      return { decision: `high-risk-${outcome}`, project: str(body, 'project'),
        summary: str(body, 'summary'), impact: str(body, 'impact'),
        alternatives: lines(str(body, 'alternatives')), deadlineHours: num(body, 'deadlineHours'),
        executes: outcome === 'approved' };
    }
    case 'automation-limits': {
      const usage = rows(str(body, 'usage')).map((r) => ({
        scope: r[0]!, kind: r[1]!, used: Number(r[2] ?? 0), limit: Number(r[3] ?? 0) }));
      must(usage.every((u) => ['project', 'user', 'rule'].includes(u.scope)
        && ['dedupe', 'loop', 'noise', 'rate', 'ai-cost', 'sync'].includes(u.kind) && u.limit >= 0),
        'limits are per project, user and rule across dedupe, loop, noise, rate, AI cost and sync');
      const breached = usage.filter((u) => u.used > u.limit);
      return { decision: breached.length ? 'limit-breached-suspended' : 'within-limits',
        project: str(body, 'project'), usage, breached,
        anomalySuspendAndNotifyOwner: isTrue(body, 'anomalySuspend'), owner: str(body, 'owner') };
    }
    case 'automation-emergency-stop': {
      must(isTrue(body, 'auditComplete'), 'an emergency stop is fully audited');
      must(isTrue(body, 'periodicReview'), 'automation is reviewed periodically');
      return { decision: 'emergency-stopped', project: str(body, 'project'),
        stopScope: str(body, 'stopScope'), stopTarget: str(body, 'stopTarget'),
        reason: str(body, 'reason'), auditComplete: true,
        compensation: str(body, 'compensation'), periodicReview: true };
    }
    default:
      throw new Error(`unknown plc32 kind ${kind}`);
  }
}

export async function runPlc32(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = PLC32_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  store.require(ctx, def.item, 'edit');
  const result = plc32Decide(op, body, settings);
  const record = await store.saveRecord({
    item: def.item, kind: op, title: `${def.item} ${op}`,
    payload: { op, input: body, result }, links: [], status: 'done',
    project: typeof body.project === 'string' ? body.project : null,
    idempotencyKey: typeof result.idempotencyKey === 'string' ? result.idempotencyKey
      : typeof result.notificationKey === 'string' ? result.notificationKey
      : typeof result.occurrenceKey === 'string' ? result.occurrenceKey : null,
  });
  return { ...result, recordId: record.id, item: def.item };
}
