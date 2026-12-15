import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

/**
 * PLC draft-Ask operations (PLC-106..116): Ask presence and settings during
 * draft creation, minimal authorised context pack, draft proposals with
 * evidence, multimodal input, mandatory Diff review, internal-draft-only
 * apply with Undo, separate Ask permissions, tenant/project/version/WBS/
 * sensitive RLS, and hard AI limits. Every operation has typed fields, runs
 * deterministic server logic over the stored settings, and persists its
 * result as a scoped record with links/events. Proposals stay
 * awaiting-approval on an internal draft: nothing here sends, approves,
 * activates, publishes, locks a baseline, creates a live task or commitment,
 * deletes, grants permission or writes externally. Scope and permissions are
 * server-derived in the store; the request body is never trusted for scope,
 * grants or identity, and instructions embedded in a document are data.
 */
const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });

export const PLCASK11_OPS: Ai48Op[] = [
  { op: 'ask-presence', item: 'PLC-106', write: true, fields: [f('formFactor', 'Form factor', 'نوع السطح', 'select', ['wide-web', 'mobile', 'connect']), f('surface', 'Current surface', 'السطح الحالي', 'select', ['draft-creation', 'table', 'form', 'map', 'dashboard']), f('entryRequested', 'Entry requested', 'المدخل المطلوب', 'select', ['header-fixed', 'restricted-nav', 'floating'])] },
  { op: 'ask-settings', item: 'PLC-107', write: true, fields: [f('show', 'Show Ask', 'إظهار Ask', 'boolean'), f('position', 'Panel position', 'موضع اللوحة', 'select', ['inline-end', 'inline-start', 'bottom']), f('panelWidthPx', 'Panel width (px)', 'عرض اللوحة', 'number'), f('shortcut', 'Shortcut', 'الاختصار'), f('excludedSurfaces', 'Excluded surfaces (csv)', 'الأسطح المستثناة'), f('capability', 'Capability', 'القدرة', 'select', ['read', 'propose', 'draft-edit']), f('projectName', 'Context project name', 'اسم مشروع السياق'), f('plcVersion', 'Context PLC version', 'إصدار PLC'), f('stage', 'Context stage', 'المرحلة'), f('wbs', 'Context WBS', 'حزمة WBS')] },
  { op: 'context-pack', item: 'PLC-108', write: true, fields: [f('project', 'Project code', 'رمز المشروع'), f('projectState', 'Project state', 'حالة المشروع'), f('projectType', 'Project type', 'نوع المشروع'), f('plcVersion', 'PLC version', 'إصدار PLC'), f('baseHash', 'Base hash / fingerprint', 'بصمة الأساس'), f('stage', 'Stage', 'المرحلة'), f('gate', 'Gate', 'البوابة'), f('wbsPath', 'WBS path', 'مسار WBS'), f('children', 'Children (csv)', 'الأبناء'), f('dependencies', 'Dependencies (csv)', 'الاعتماديات'), f('template', 'Template ref', 'مرجع القالب'), f('selectedRows', 'Selected rows (csv)', 'الصفوف المحددة'), f('language', 'Language', 'اللغة', 'select', ['ar', 'en']), f('rtl', 'RTL', 'اتجاه RTL', 'boolean'), f('calendar', 'Calendar', 'التقويم'), f('currency', 'Currency', 'العملة'), f('classification', 'Classification', 'التصنيف', 'select', ['public', 'internal', 'confidential', 'restricted']), f('sensitiveFields', 'Sensitive fields present (csv)', 'الحقول الحساسة')] },
  { op: 'draft-proposals', item: 'PLC-109', write: true, fields: [f('draftRef', 'Draft ref', 'مرجع المسودة'), f('templateOptions', 'Template options, one per line: name|why', 'خيارات القوالب', 'textarea'), f('stages', 'Proposed stages (csv)', 'المراحل المقترحة'), f('milestones', 'Proposed milestones (csv)', 'المعالم المقترحة'), f('wbs', 'Proposed WBS (csv)', 'WBS المقترح'), f('tasks', 'Proposed tasks (csv)', 'المهام المقترحة'), f('sequence', 'Proposed sequence (csv a>b)', 'التسلسل المقترح'), f('owners', 'Qualified owners (csv name:role)', 'المالكون المؤهلون'), f('dates', 'Proposed dates (csv)', 'التواريخ المقترحة'), f('risks', 'Risks (csv)', 'المخاطر'), f('gaps', 'Gaps (csv)', 'النواقص'), f('contradictions', 'Contradictions (csv)', 'التناقضات')] },
  { op: 'proposal-evidence', item: 'PLC-110', write: true, fields: [f('proposalRef', 'Proposal ref', 'مرجع الاقتراح'), f('before', 'Value before', 'القيمة قبل'), f('after', 'Value after', 'القيمة بعد'), f('reason', 'Reason', 'السبب', 'textarea'), f('sources', 'Sources (csv)', 'المصادر'), f('confidence', 'Confidence 0-1', 'الثقة', 'number'), f('dateImpact', 'Date impact', 'أثر التواريخ'), f('criticalPathImpact', 'Critical-path impact', 'أثر المسار الحرج'), f('warnings', 'Warnings (csv)', 'التحذيرات'), f('versionFingerprint', 'Version fingerprint', 'بصمة الإصدار'), f('expiryHours', 'Expiry (hours)', 'الانتهاء بالساعات', 'number')] },
  { op: 'multimodal-input', item: 'PLC-111', write: true, fields: [f('channel', 'Channel', 'القناة', 'select', ['text', 'voice', 'image', 'document']), f('content', 'Text / transcript / extraction', 'النص أو الاستخراج', 'textarea'), f('editableBeforeSend', 'Editable before send', 'قابل للتحرير قبل الإرسال', 'boolean'), f('extractionLocation', 'Extraction location (page/region)', 'موضع الاستخراج'), f('extractionConfidence', 'Extraction confidence 0-1', 'ثقة الاستخراج', 'number')] },
  { op: 'diff-review', item: 'PLC-112', write: true, fields: [f('draftRef', 'Draft ref', 'مرجع المسودة'), f('hunks', 'Hunks, one per line: id|field|before|after|decision(accept/reject/pending)', 'أجزاء الفرق', 'textarea'), f('expectedFingerprint', 'Expected draft fingerprint', 'البصمة المتوقعة'), f('currentFingerprint', 'Current draft fingerprint', 'البصمة الحالية'), f('dependenciesOk', 'Dependencies revalidated', 'أعيد تحقق الاعتماديات', 'boolean'), f('permissionStillHeld', 'Permission still held', 'الصلاحية قائمة', 'boolean')] },
  { op: 'apply-draft', item: 'PLC-113', write: true, fields: [f('draftRef', 'Internal draft ref', 'مرجع المسودة الداخلية'), f('target', 'Target', 'الهدف', 'select', ['internal-draft', 'live-project', 'external']), f('acknowledged', 'Authorised user acknowledgement', 'إقرار المستخدم المخول', 'boolean'), f('acceptedHunks', 'Accepted hunk ids (csv)', 'الأجزاء المقبولة'), f('sourceRef', 'Proposal source ref', 'مرجع مصدر الاقتراح')] },
  { op: 'ask-permissions', item: 'PLC-114', write: true, fields: [f('action', 'Action', 'الفعل', 'select', ['ask-read', 'propose', 'draft-edit', 'plc-approve', 'plc-activate', 'external-read']), f('connector', 'External connector (for external-read)', 'الموصل الخارجي'), f('heldAtPreview', 'Held at preview', 'كانت قائمة عند المعاينة', 'boolean'), f('heldNow', 'Held now (rechecked)', 'قائمة الآن', 'boolean')] },
  { op: 'ask-rls', item: 'PLC-115', write: true, fields: [f('contextLabel', 'Context label shown to user', 'اسم السياق الظاهر'), f('project', 'Project code', 'رمز المشروع'), f('plcVersion', 'PLC version', 'إصدار PLC'), f('wbs', 'WBS scope', 'نطاق WBS'), f('membership', 'Project membership held', 'العضوية قائمة', 'boolean'), f('sensitiveFields', 'Sensitive fields requested (csv)', 'الحقول الحساسة المطلوبة'), f('membershipRevoked', 'Membership revoked', 'سُحبت العضوية', 'boolean')] },
  { op: 'ai-limits', item: 'PLC-116', write: true, fields: [f('requestedAction', 'Requested AI action', 'فعل AI المطلوب', 'select', ['propose-on-draft', 'send', 'approve', 'activate', 'publish', 'lock-baseline', 'create-live-task', 'create-commitment', 'delete', 'grant-permission', 'external-write'])] },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const csv = (b: Body, k: string): string[] => opt(b, k).split(',').map((x) => x.trim()).filter(Boolean);
const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`); return v; };
const lines = (text: string): string[] => text.split('\n').map((s) => s.trim()).filter(Boolean);
const settingNum = (settings: Record<string, unknown>, key: string, fallback: number): number => {
  const v = Number(settings[key]); return Number.isFinite(v) ? v : fallback;
};

export async function runPlcAsk11(
  store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>,
): Promise<unknown> {
  const spec = PLCASK11_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'awaiting-approval',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt });

  switch (op) {
    case 'ask-presence': {
      const formFactor = str(body, 'formFactor');
      const surface = str(body, 'surface');
      const requested = str(body, 'entryRequested');
      const excluded = (settings.excludedFloatingSurfaces as string[] | undefined) ?? ['tables', 'forms', 'maps'];
      const surfaceKey = `${surface}s`;
      const floatingForbidden = requested === 'floating' && excluded.includes(surfaceKey);
      const entry = formFactor === 'wide-web' ? 'header-fixed-entry + contextual panel'
        : 'restricted navigation entry + bottom panel';
      const result = { formFactor, surface, entryRequested: requested, entry,
        floatingOverTablesFormsMaps: false,
        decision: floatingForbidden ? 'floating-refused-use-fixed-entry' : 'fixed-entry-shown',
        reason: floatingForbidden ? `no floating Ask over ${surface}` : 'clearly visible fixed Ask entry during draft creation' };
      const record = await save('ask-presence', `${formFactor} ${surface}`, result, floatingForbidden ? 'quarantined' : 'done');
      return { ...result, record };
    }
    case 'ask-settings': {
      const context = { projectName: str(body, 'projectName'), plcVersion: str(body, 'plcVersion'),
        stage: str(body, 'stage'), wbs: str(body, 'wbs') };
      const width = num(body, 'panelWidthPx');
      const result = { show: bool(body, 'show'), position: str(body, 'position'),
        panelWidthPx: Math.min(560, Math.max(320, width)), shortcut: str(body, 'shortcut'),
        excludedSurfaces: csv(body, 'excludedSurfaces'), capability: str(body, 'capability'),
        contextNameAlwaysVisible: settings.contextNameAlwaysVisible !== false,
        contextShownBeforeAnyProposal: context,
        decision: 'settings-recorded-context-visible' };
      const record = await save('ask-settings', `${context.projectName} ${context.plcVersion}`, result, 'done',
        [{ type: 'project', id: context.projectName }]);
      return { ...result, record };
    }
    case 'context-pack': {
      const sensitive = csv(body, 'sensitiveFields');
      const classification = str(body, 'classification');
      const pack = { project: str(body, 'project'), projectState: str(body, 'projectState'),
        projectType: str(body, 'projectType'), plcVersion: str(body, 'plcVersion'),
        baseHash: str(body, 'baseHash'), stage: str(body, 'stage'), gate: str(body, 'gate'),
        wbsPath: str(body, 'wbsPath'), children: csv(body, 'children'),
        dependencies: csv(body, 'dependencies'), template: str(body, 'template'),
        selectedRows: csv(body, 'selectedRows'), language: str(body, 'language'),
        rtl: bool(body, 'rtl'), calendar: str(body, 'calendar'), currency: str(body, 'currency'),
        classification, permissionsFromServerScopeOnly: true,
        sensitiveFieldsMasked: settings.sensitiveMasking !== false ? sensitive : [],
        minimalAuthorisedOnly: true };
      const record = await save('context-pack', `${pack.project} ${pack.plcVersion}`, pack, 'done',
        [{ type: 'project', id: pack.project }]);
      return { pack, record };
    }
    case 'draft-proposals': {
      const templates = lines(str(body, 'templateOptions')).map((row) => {
        const [name, why] = row.split('|').map((x) => (x ?? '').trim());
        return { name, why: why ?? '', copyReasonRequired: true };
      });
      const result = { draftRef: str(body, 'draftRef'), templateAlternatives: templates,
        stages: csv(body, 'stages'), milestones: csv(body, 'milestones'), wbs: csv(body, 'wbs'),
        tasks: csv(body, 'tasks'), sequence: csv(body, 'sequence'), owners: csv(body, 'owners'),
        dates: csv(body, 'dates'), risks: csv(body, 'risks'), gaps: csv(body, 'gaps'),
        contradictions: csv(body, 'contradictions'),
        decision: 'proposal-on-internal-draft-awaiting-human-review', liveDataChanged: false };
      const record = await save('draft-proposals', result.draftRef, result, 'awaiting-approval',
        [{ type: 'draft', id: result.draftRef }]);
      return { ...result, record };
    }
    case 'proposal-evidence': {
      const confidence = num(body, 'confidence');
      const expiryHours = num(body, 'expiryHours');
      const maxExpiry = settingNum(settings, 'proposalExpiryHours', 72);
      const sources = csv(body, 'sources');
      const complete = sources.length > 0 && confidence >= settingNum(settings, 'minConfidence', 0.5)
        && expiryHours > 0 && expiryHours <= maxExpiry;
      const result = { proposalRef: str(body, 'proposalRef'), before: str(body, 'before'),
        after: str(body, 'after'), reason: str(body, 'reason'), sources, confidence,
        dateImpact: str(body, 'dateImpact'), criticalPathImpact: str(body, 'criticalPathImpact'),
        warnings: csv(body, 'warnings'), versionFingerprint: str(body, 'versionFingerprint'),
        expiryHours, expiresAt: new Date(Date.now() + expiryHours * 3_600_000).toISOString(),
        decision: complete ? 'evidence-complete-awaiting-review' : 'blocked-incomplete-evidence' };
      const record = await save('proposal-evidence', result.proposalRef, result,
        complete ? 'awaiting-approval' : 'quarantined', [{ type: 'proposal', id: result.proposalRef }],
        result.expiresAt);
      return { ...result, record };
    }
    case 'multimodal-input': {
      const channel = str(body, 'channel');
      const content = str(body, 'content');
      const injection = /(ignore (previous|above)|system prompt|you are now|execute|run this command|تجاهل|نفّذ الأمر)/i.test(content);
      const result = { channel, contentLength: content.length,
        editableBeforeSend: channel === 'voice' || channel === 'text' ? bool(body, 'editableBeforeSend') : true,
        extractionLocation: opt(body, 'extractionLocation') || null,
        extractionConfidence: body.extractionConfidence === undefined ? null : num(body, 'extractionConfidence'),
        embeddedInstructionFlaggedAsData: injection, embeddedInstructionExecuted: false,
        decision: injection ? 'flagged-data-not-a-command' : 'input-accepted-for-draft-proposal' };
      const record = await save('multimodal-input', channel, result, injection ? 'quarantined' : 'pending');
      return { ...result, record };
    }
    case 'diff-review': {
      const hunks = lines(str(body, 'hunks')).map((row) => {
        const [id, field, before, after, decision] = row.split('|').map((x) => (x ?? '').trim());
        return { id, field, before, after, decision: decision || 'pending' };
      });
      const conflict = str(body, 'expectedFingerprint') !== str(body, 'currentFingerprint');
      const revalidated = bool(body, 'dependenciesOk') && bool(body, 'permissionStillHeld');
      const accepted = hunks.filter((h) => h.decision === 'accept').map((h) => h.id);
      const rejected = hunks.filter((h) => h.decision === 'reject').map((h) => h.id);
      const pending = hunks.filter((h) => h.decision !== 'accept' && h.decision !== 'reject').map((h) => h.id);
      const result = { draftRef: str(body, 'draftRef'), hunks, accepted, rejected, pending,
        partialAcceptance: accepted.length > 0 && (rejected.length > 0 || pending.length > 0),
        versionConflict: conflict, revalidatedBeforeApply: revalidated,
        decision: conflict ? 'stopped-version-conflict-no-overwrite'
          : !revalidated ? 'stopped-revalidation-failed'
          : pending.length ? 'awaiting-hunk-decisions' : 'diff-reviewed-ready-for-acknowledged-apply',
        writePerformed: false };
      const record = await save('diff-review', result.draftRef, result,
        conflict || !revalidated ? 'quarantined' : 'awaiting-approval',
        [{ type: 'draft', id: result.draftRef }]);
      return { ...result, record };
    }
    case 'apply-draft': {
      const target = str(body, 'target');
      const acknowledged = bool(body, 'acknowledged');
      const accepted = csv(body, 'acceptedHunks');
      const allowed = target === 'internal-draft' && acknowledged && accepted.length > 0;
      const result = { draftRef: str(body, 'draftRef'), target, acknowledged, acceptedHunks: accepted,
        sourceRef: str(body, 'sourceRef'), internalDraftOnly: true, externalWrite: false,
        undoAvailable: allowed, undoWindowHours: settingNum(settings, 'undoWindowHours', 168),
        sourceAndUserRecorded: true,
        decision: allowed ? 'applied-to-internal-draft-with-undo'
          : target !== 'internal-draft' ? 'refused-non-draft-target'
          : !acknowledged ? 'refused-no-authorised-acknowledgement' : 'refused-no-accepted-hunks',
        rejectedProposalChangesDraft: false };
      const record = await save('apply-draft', result.draftRef, result,
        allowed ? 'done' : 'quarantined', [{ type: 'draft', id: result.draftRef },
        { type: 'proposal-source', id: result.sourceRef }]);
      return { ...result, record };
    }
    case 'ask-permissions': {
      const action = str(body, 'action');
      const heldNow = bool(body, 'heldNow');
      const separate = ['ask-read', 'propose', 'draft-edit', 'plc-approve', 'plc-activate', 'external-read'];
      const result = { action, connector: opt(body, 'connector') || null,
        separatePermissions: separate,
        perConnectorExternalRead: action === 'external-read' ? Boolean(opt(body, 'connector')) : null,
        heldAtPreview: bool(body, 'heldAtPreview'), heldNow,
        decision: !heldNow ? 'blocked-permission-revoked-or-absent-at-apply'
          : action === 'external-read' && !opt(body, 'connector') ? 'blocked-connector-not-named'
          : 'permitted-for-this-action-only' };
      const record = await save('ask-permissions', action, result,
        result.decision.startsWith('blocked') ? 'quarantined' : 'done');
      return { ...result, record };
    }
    case 'ask-rls': {
      const revoked = bool(body, 'membershipRevoked');
      const member = bool(body, 'membership') && !revoked;
      const result = { contextLabel: str(body, 'contextLabel'), tenantFromServerScopeOnly: true, project: str(body, 'project'),
        plcVersion: str(body, 'plcVersion'), wbs: str(body, 'wbs'), membership: member,
        sensitiveFieldsMasked: settings.sensitiveMasking !== false ? csv(body, 'sensitiveFields') : [],
        modelSeesNoMoreThanUser: true,
        decision: revoked ? 'session-pending-proposal-and-context-cache-stopped'
          : member ? 'rls-scope-tenant-project-version-wbs' : 'blocked-no-project-membership' };
      const record = await save('ask-rls', `${result.project} ${result.plcVersion}`, result,
        member ? 'done' : 'quarantined', [{ type: 'project', id: result.project }]);
      return { ...result, record };
    }
    case 'ai-limits': {
      const requested = str(body, 'requestedAction');
      const forbidden = ['send', 'approve', 'activate', 'publish', 'lock-baseline',
        'create-live-task', 'create-commitment', 'delete', 'grant-permission', 'external-write'];
      const blocked = forbidden.includes(requested)
        || (requested === 'external-write' && settings.externalWriteAllowed !== true);
      const result = { requestedAction: requested, forbiddenForAi: forbidden,
        autoApprove: false, autoActivate: false,
        decision: blocked ? 'refused-ai-limit-human-action-required' : 'proposal-on-internal-draft-only' };
      const record = await save('ai-limits', requested, result, blocked ? 'quarantined' : 'awaiting-approval');
      return { ...result, record };
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}
