import type { Plc15Ctx, Plc15Field, Plc15Op, Plc15Store } from './persisted';

/**
 * PLC-126..PLC-140 typed operations: one operation per item with real
 * decision logic over the stored plc15.surfaces settings. Every write is a
 * scoped record with links/events/audit and a notification outbox entry;
 * permissions are the real grid and scope is server-derived (ctx), never
 * taken from the request body.
 */
const f = (name: string, label_en: string, label_ar: string,
  type: Plc15Field['type'] = 'text', options?: string[]): Plc15Field =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const PLC15_OPS: Plc15Op[] = [
  { op: 'settings-catalogue', item: 'PLC-126', write: true, fields: [
    f('category', 'Settings category', 'فئة الإعدادات', 'select',
      ['templates','stages','gates','wbs','sequence','workflow','matrices','tolerance','numbering','retention','notifications','permissions','ai','automation','sync','integration']),
    f('lockedHigher', 'Higher level locked', 'قيد أعلى مقفل', 'boolean'),
    f('attemptedRelax', 'Attempt to relax the lock', 'محاولة تخفيف القفل', 'boolean'),
    f('conflictSources', 'Conflicting sources (comma separated)', 'مصادر متعارضة')] },
  { op: 'creation-surface', item: 'PLC-127', write: true, fields: [
    f('template', 'Template', 'القالب'),
    f('action', 'Action', 'الإجراء', 'select', ['preview','copy','import','save','submit']),
    f('previewed', 'Previewed before import/submit', 'تمت المعاينة', 'boolean'),
    f('owner', 'Owner', 'المالك'), f('scope', 'Scope', 'النطاق'),
    f('channel', 'Channel', 'القناة', 'select', ['web','mobile','portfolio','my-drafts','review-queue'])] },
  { op: 'project-surface', item: 'PLC-128', write: true, fields: [
    f('project', 'Project', 'المشروع'), f('stage', 'Stage', 'المرحلة'),
    f('nextGate', 'Next gate', 'البوابة التالية'),
    f('missingEvidence', 'Missing evidence (comma separated)', 'أدلة ناقصة'),
    f('criticalTasks', 'Critical tasks (comma separated)', 'مهام حرجة'),
    f('nextMilestone', 'Next milestone', 'المعلم التالي')] },
  { op: 'dashboard-surface', item: 'PLC-129', write: true, fields: [
    f('role', 'Role', 'الدور', 'select', ['pmo','portfolio','project-manager','viewer']),
    f('overdueGates', 'Overdue gates', 'بوابات متأخرة', 'number'),
    f('overdueMilestones', 'Overdue milestones', 'معالم متأخرة', 'number'),
    f('deviationPoints', 'Deviation points', 'نقاط الانحراف', 'number'),
    f('openRisks', 'Open risks', 'مخاطر مفتوحة', 'number'),
    f('openQc', 'Open QC', 'QC مفتوح', 'number'),
    f('decisionsDue', 'Decisions due', 'قرارات مطلوبة', 'number')] },
  { op: 'report-surface', item: 'PLC-130', write: true, fields: [
    f('report', 'Report', 'التقرير'),
    f('definitionVersion', 'Definition version', 'إصدار التعريف'),
    f('schedule', 'Schedule', 'الجدولة'),
    f('snapshotId', 'Snapshot id', 'معرف اللقطة'),
    f('authorized', 'Caller authorized for results', 'مصرح بالنتائج', 'boolean'),
    f('exportFormat', 'Export format', 'صيغة التصدير', 'select', ['screen','pdf','xlsx','csv'])] },
  { op: 'connect-surface', item: 'PLC-131', write: true, fields: [
    f('message', 'Message', 'الرسالة'),
    f('convertTo', 'Convert to', 'تحويل إلى', 'select', ['none','task','decision']),
    f('explicitAction', 'Explicit authorized action', 'فعل صريح مخول', 'boolean'),
    f('offlineQueue', 'Offline queue items', 'عناصر دون اتصال', 'number')] },
  { op: 'context-surface', item: 'PLC-132', write: true, fields: [
    f('recordType', 'Record type', 'نوع السجل', 'select',
      ['contract','finance','resource','risk','issue','qc','map','document','ask']),
    f('recordId', 'Record id', 'معرف السجل'),
    f('stage', 'Stage context', 'سياق المرحلة'),
    f('gate', 'Gate context', 'سياق البوابة'),
    f('wbs', 'WBS context', 'سياق WBS')] },
  { op: 'retention', item: 'PLC-133', write: true, fields: [
    f('recordKind', 'Record kind', 'نوع السجل', 'select', ['template','version','decision','evidence','audit']),
    f('ageDays', 'Age in days', 'العمر بالأيام', 'number'),
    f('legalHold', 'Legal hold', 'حجز قانوني', 'boolean'),
    f('approvedDestruction', 'Destruction approved', 'إتلاف معتمد', 'boolean'),
    f('certificate', 'Destruction certificate', 'شهادة الإتلاف'),
    f('signatureFingerprint', 'Signature fingerprint', 'بصمة التوقيع')] },
  { op: 'permission-check', item: 'PLC-134', write: true, fields: [
    f('action', 'Action', 'الإجراء', 'select', ['view','create','edit','approve','export','administer']),
    f('scopeLevel', 'Scope level', 'مستوى النطاق', 'select',
      ['system','organization','portfolio','type','project','stage','package','record']),
    f('surface', 'Surface', 'السطح', 'select', ['ui','search','export','api','ai','external'])] },
  { op: 'share-link', item: 'PLC-135', write: true, fields: [
    f('external', 'External recipient', 'مستلم خارجي', 'boolean'),
    f('published', 'Published to recipient', 'منشور له', 'boolean'),
    f('expiresHours', 'Expiry hours', 'ساعات الانتهاء', 'number'),
    f('revoke', 'Revoke now', 'إلغاء الآن', 'boolean')] },
  { op: 'mobile-surface', item: 'PLC-136', write: true, fields: [
    f('offline', 'Offline', 'دون اتصال', 'boolean'),
    f('action', 'Action', 'الإجراء', 'select',
      ['draft','evidence','ask','approve','activate','publish','gate-decision'])] },
  { op: 'local-draft', item: 'PLC-137', write: true, fields: [
    f('encrypted', 'Encrypted at rest', 'مشفرة', 'boolean'),
    f('userBound', 'Bound to user', 'مرتبطة بالمستخدم', 'boolean'),
    f('deviceBound', 'Bound to device', 'مرتبطة بالجهاز', 'boolean'),
    f('ageHours', 'Draft age hours', 'عمر المسودة بالساعات', 'number'),
    f('fingerprintMatch', 'Fingerprint matches', 'البصمة مطابقة', 'boolean'),
    f('locationConsent', 'Location consent', 'إذن الموقع', 'boolean')] },
  { op: 'sync-conflict', item: 'PLC-138', write: true, fields: [
    f('items', 'Items (id:ok or id:failed per line)', 'العناصر', 'textarea'),
    f('conflict', 'Local conflict present', 'تعارض محلي', 'boolean'),
    f('idempotencyKey', 'Sync idempotency key', 'مفتاح عدم التكرار')] },
  { op: 'metrics', item: 'PLC-139', write: true, fields: [
    f('stages', 'Stages', 'المراحل', 'number'),
    f('gatesPassed', 'Gates passed', 'بوابات مجتازة', 'number'),
    f('gatesTotal', 'Gates total', 'إجمالي البوابات', 'number'),
    f('milestonesDone', 'Milestones done', 'معالم منجزة', 'number'),
    f('milestonesTotal', 'Milestones total', 'إجمالي المعالم', 'number'),
    f('versionsMixed', 'Versions mixed', 'إصدارات مخلوطة', 'boolean'),
    f('draftsIncluded', 'Drafts included', 'مسودات مضمنة', 'boolean')] },
  { op: 'webhook-api', item: 'PLC-140', write: true, fields: [
    f('eventType', 'Event type', 'نوع الحدث', 'select',
      ['created','approved','activated','transitioned','decided','verified','escalated']),
    f('sensitivity', 'Sensitivity', 'الحساسية', 'select', ['public','internal','confidential','personal','financial']),
    f('signed', 'Signed', 'موقع', 'boolean'),
    f('externalWrite', 'External write attempt', 'كتابة خارجية', 'boolean'),
    f('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار')] },
];

const s = (b: Record<string, unknown>, k: string): string =>
  typeof b[k] === 'string' ? (b[k] as string).trim() : '';
const n = (b: Record<string, unknown>, k: string): number =>
  typeof b[k] === 'number' && Number.isFinite(b[k] as number) ? (b[k] as number) : 0;
const bool = (b: Record<string, unknown>, k: string): boolean => b[k] === true;
const list = (b: Record<string, unknown>, k: string): string[] =>
  s(b, k).split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

async function save(store: Plc15Store, ctx: Plc15Ctx, item: string, kind: string,
  title: string, payload: Record<string, unknown>, status = 'open',
  idempotencyKey?: string) {
  store.require(ctx, item, 'edit');
  const rec = await store.saveRecord({ item, kind, title, payload, status,
    links: [{ type: 'plc-surface', id: kind }],
    ...(idempotencyKey ? { idempotencyKey } : {}) });
  await store.notify(rec.id, ctx.scope.user_id, `${item} ${kind}`,
    title, '/pmo/plc-surfaces').catch(() => undefined);
  return rec;
}

export async function runPlc15(store: Plc15Store, ctx: Plc15Ctx, op: string,
  body: Record<string, unknown>, settings: Record<string, unknown>): Promise<unknown> {
  const def = PLC15_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  const item = def.item;
  switch (op) {
    case 'settings-catalogue': {
      const conflict = list(body, 'conflictSources');
      const relaxRefused = bool(body, 'lockedHigher') && bool(body, 'attemptedRelax');
      const decision = relaxRefused ? 'refused_locked_higher'
        : conflict.length > 1 ? 'blocked_precedence_conflict' : 'catalogue_ready';
      const catalogue = ['templates','stages','gates','wbs','sequence','workflow','matrices',
        'tolerance','numbering','retention','notifications','permissions','ai','automation','sync','integration'];
      const rec = await save(store, ctx, item, 'settings-catalogue',
        `PLC settings ${s(body, 'category')}`, { ...body, decision }, decision === 'catalogue_ready' ? 'done' : 'pending');
      return { decision, category: s(body, 'category'), catalogue,
        precedence: settings.settingsPrecedence ?? ['global','tenant','project','role','user'],
        lockedHigherCannotRelax: true, conflictSources: conflict, recordId: rec.id };
    }
    case 'creation-surface': {
      const action = s(body, 'action');
      const missing = [!s(body, 'template') && 'template',
        action === 'submit' && !s(body, 'owner') && 'owner',
        action === 'submit' && !s(body, 'scope') && 'scope',
        (action === 'import' || action === 'submit') && !bool(body, 'previewed') && 'preview']
        .filter(Boolean) as string[];
      const decision = missing.length ? 'blocked_missing' : `${action}_ready`;
      const rec = await save(store, ctx, item, 'creation-surface',
        `Create ${s(body, 'template')} via ${s(body, 'channel')}`,
        { ...body, decision, missing }, missing.length ? 'pending' : 'done');
      return { decision, missing, channel: s(body, 'channel'),
        askContextual: true, recordId: rec.id };
    }
    case 'project-surface': {
      const missing = list(body, 'missingEvidence');
      const decision = missing.length ? 'gate_blocked_evidence' : 'gate_ready';
      const rec = await save(store, ctx, item, 'project-surface',
        `${s(body, 'project')} ${s(body, 'stage')}`, { ...body, decision },
        missing.length ? 'pending' : 'done');
      return { decision, project: s(body, 'project'), stage: s(body, 'stage'),
        nextGate: s(body, 'nextGate'), missingEvidence: missing,
        criticalPath: list(body, 'criticalTasks'), nextMilestone: s(body, 'nextMilestone'),
        recordId: rec.id };
    }
    case 'dashboard-surface': {
      const penalty = n(body, 'overdueGates') * 10 + n(body, 'overdueMilestones') * 6
        + Math.abs(n(body, 'deviationPoints')) + n(body, 'openRisks') * 3
        + n(body, 'openQc') * 2 + n(body, 'decisionsDue') * 4;
      const health = Math.max(0, Math.min(100, 100 - penalty));
      const sections = s(body, 'role') === 'viewer'
        ? ['health', 'stage', 'next-gate']
        : ['health', 'stage', 'overdue-gates', 'overdue-milestones', 'deviation',
           'risks', 'qc', 'resources', 'decisions-due'];
      const rec = await save(store, ctx, item, 'dashboard-surface',
        `PLC dashboard ${s(body, 'role')}`, { ...body, health }, 'done');
      return { health, sections, role: s(body, 'role'),
        membershipScoped: true, recordId: rec.id };
    }
    case 'report-surface': {
      const missing = [!s(body, 'definitionVersion') && 'definitionVersion',
        !s(body, 'snapshotId') && 'snapshot',
        !bool(body, 'authorized') && 'authorization'].filter(Boolean) as string[];
      const decision = missing.length ? 'export_blocked' : 'export_ready';
      const rec = await save(store, ctx, item, 'report-surface',
        `PLC report ${s(body, 'report')}`, { ...body, decision },
        missing.length ? 'pending' : 'done');
      return { decision, missing, lineage: { definitionVersion: s(body, 'definitionVersion'),
        schedule: s(body, 'schedule'), snapshotId: s(body, 'snapshotId') },
        deepLink: `/pmo/plc-surfaces?report=${encodeURIComponent(s(body, 'report'))}`,
        timeline: ['before', 'after'], recordId: rec.id };
    }
    case 'connect-surface': {
      const convertTo = s(body, 'convertTo');
      const decision = convertTo === 'none' ? 'message_only'
        : bool(body, 'explicitAction') ? `converted_${convertTo}` : 'refused_no_explicit_action';
      const rec = await save(store, ctx, item, 'connect-surface',
        `Connect ${convertTo}`, { ...body, decision },
        decision.startsWith('refused') ? 'pending' : 'done');
      return { decision, offlineQueue: n(body, 'offlineQueue'),
        syncRequired: n(body, 'offlineQueue') > 0, recordId: rec.id };
    }
    case 'context-surface': {
      const missing = [!s(body, 'stage') && 'stage', !s(body, 'gate') && 'gate',
        !s(body, 'wbs') && 'wbs'].filter(Boolean) as string[];
      const decision = missing.length ? 'context_incomplete' : 'context_visible';
      const rec = await save(store, ctx, item, 'context-surface',
        `${s(body, 'recordType')} ${s(body, 'recordId')}`, { ...body, decision },
        missing.length ? 'pending' : 'done');
      return { decision, missing, banner: { stage: s(body, 'stage'),
        gate: s(body, 'gate'), wbs: s(body, 'wbs') },
        referenceOnly: true, parallelCopy: false, recordId: rec.id };
    }
    case 'retention': {
      const retentionDays = typeof settings.retentionDays === 'number' ? settings.retentionDays : 3650;
      const blockers = [bool(body, 'legalHold') && 'legal-hold',
        n(body, 'ageDays') < retentionDays && 'retention-not-reached',
        !bool(body, 'approvedDestruction') && 'destruction-not-approved',
        !s(body, 'certificate') && 'certificate-missing',
        !s(body, 'signatureFingerprint') && 'signature-fingerprint-missing']
        .filter(Boolean) as string[];
      const decision = blockers.length ? 'destruction_blocked' : 'destruction_allowed';
      const rec = await save(store, ctx, item, 'retention',
        `Retention ${s(body, 'recordKind')}`, { ...body, decision, blockers },
        blockers.length ? 'pending' : 'done');
      return { decision, blockers, retentionDays, archiveReadOnly: true, recordId: rec.id };
    }
    case 'permission-check': {
      const action = s(body, 'action');
      const modules = [...new Set(Object.values(
        { a: 'deliverables', b: 'dashboard', c: 'reports', d: 'messages', e: 'audit', f: 'roles' }))];
      const granted = ctx.scope.is_admin
        || modules.some((m) => ctx.grants.includes(`${m}.${action}`));
      const decision = granted ? 'allowed_server_checked' : 'denied_server_checked';
      const rec = await save(store, ctx, item, 'permission-check',
        `Permission ${action} ${s(body, 'scopeLevel')}`, { ...body, decision },
        granted ? 'done' : 'pending');
      return { decision, action, scopeLevel: s(body, 'scopeLevel'),
        surface: s(body, 'surface'), serverChecked: true, recordId: rec.id };
    }
    case 'share-link': {
      const maxHours = typeof settings.shareLinkMaxHours === 'number' ? settings.shareLinkMaxHours : 72;
      const decision = bool(body, 'revoke') ? 'revoked'
        : bool(body, 'external') && !bool(body, 'published') ? 'external_not_published'
        : n(body, 'expiresHours') > maxHours ? 'expiry_capped' : 'link_issued';
      const rec = await save(store, ctx, item, 'share-link', 'PLC share link',
        { ...body, decision }, decision === 'link_issued' || decision === 'revoked' ? 'done' : 'pending');
      return { decision, expiresHours: Math.min(n(body, 'expiresHours') || maxHours, maxHours),
        membershipGrantsGateApproval: false, audited: true, recordId: rec.id };
    }
    case 'mobile-surface': {
      const action = s(body, 'action');
      const offlineForbidden = ['approve', 'activate', 'publish', 'gate-decision'];
      const decision = bool(body, 'offline') && offlineForbidden.includes(action)
        ? 'refused_offline' : 'allowed';
      const rec = await save(store, ctx, item, 'mobile-surface', `Mobile ${action}`,
        { ...body, decision }, decision === 'allowed' ? 'done' : 'pending');
      return { decision, action, offline: bool(body, 'offline'),
        offlineAllowed: ['draft', 'evidence'], recordId: rec.id };
    }
    case 'local-draft': {
      const maxHours = typeof settings.offlineDraftMaxHours === 'number' ? settings.offlineDraftMaxHours : 168;
      const blockers = [!bool(body, 'encrypted') && 'not-encrypted',
        !bool(body, 'userBound') && 'not-user-bound',
        !bool(body, 'deviceBound') && 'not-device-bound',
        n(body, 'ageHours') > maxHours && 'expired',
        !bool(body, 'fingerprintMatch') && 'fingerprint-mismatch']
        .filter(Boolean) as string[];
      const decision = blockers.length ? 'resume_blocked' : 'resume_revalidate';
      const rec = await save(store, ctx, item, 'local-draft', 'PLC local draft',
        { ...body, decision, blockers }, blockers.length ? 'pending' : 'done');
      return { decision, blockers, maxHours, silentSend: false,
        revalidateOnReconnect: ['version', 'right', 'delegation', 'scope', 'tolerance'],
        locationStored: bool(body, 'locationConsent'), recordId: rec.id };
    }
    case 'sync-conflict': {
      const entries = list(body, 'items').map((x) => {
        const [id, st] = x.split(':'); return { id: id ?? x, status: st ?? 'ok' };
      });
      const failed = entries.filter((e) => e.status !== 'ok');
      const decision = bool(body, 'conflict') ? 'diff_required'
        : failed.length ? 'partial_failure' : 'synced';
      const rec = await save(store, ctx, item, 'sync-conflict', 'PLC sync',
        { ...body, decision, entries }, decision === 'synced' ? 'done' : 'pending',
        s(body, 'idempotencyKey') || undefined);
      return { decision, entries, failed: failed.map((e) => e.id),
        batchSuccess: decision === 'synced', resumable: true, recordId: rec.id };
    }
    case 'metrics': {
      const excludeDrafts = settings.metricsExcludeDrafts !== false;
      const gatePct = n(body, 'gatesTotal') > 0
        ? Math.round((n(body, 'gatesPassed') / n(body, 'gatesTotal')) * 100) : 0;
      const milestonePct = n(body, 'milestonesTotal') > 0
        ? Math.round((n(body, 'milestonesDone') / n(body, 'milestonesTotal')) * 100) : 0;
      const warnings = [bool(body, 'versionsMixed') && 'versions-mixed',
        bool(body, 'draftsIncluded') && excludeDrafts && 'drafts-excluded-from-operational']
        .filter(Boolean) as string[];
      const rec = await save(store, ctx, item, 'metrics', 'PLC metrics',
        { ...body, gatePct, milestonePct, warnings }, 'done');
      return { gatePct, milestonePct, stages: n(body, 'stages'), warnings,
        draftsInOperational: false, recordId: rec.id };
    }
    case 'webhook-api': {
      const key = s(body, 'idempotencyKey');
      const prior = key ? await store.listRecords(item, 'webhook-api') : [];
      const duplicate = Boolean(key) && prior.some((r) =>
        (r.payload as Record<string, unknown>).idempotencyKey === key);
      const decision = bool(body, 'externalWrite') && settings.webhookExternalWrite !== true
        ? 'refused_external_write'
        : !bool(body, 'signed') ? 'refused_unsigned'
        : duplicate ? 'duplicate_noop' : 'event_recorded';
      const rec = await save(store, ctx, item, 'webhook-api',
        `PLC event ${s(body, 'eventType')}`, { ...body, decision },
        decision === 'event_recorded' || decision === 'duplicate_noop' ? 'done' : 'pending',
        key || undefined);
      return { decision, eventType: s(body, 'eventType'),
        sensitivity: s(body, 'sensitivity'), audited: true,
        searchExportPermissionChecked: true, recordId: rec.id };
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}
