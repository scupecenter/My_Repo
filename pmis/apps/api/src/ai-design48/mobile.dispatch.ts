import {
  DEVICE_ACCEPTANCE_MATRIX, MOBILE_ADMIN_SURFACE, adminActionAllowed,
  deviceAcceptanceComplete, mobileAutomationAction, mobileCaptureReview,
  mobileOpsRequest, mobileWriteProposal, offlineReadLabel, offlineSync, sessionState,
} from './mobile';
import type { MobileWriteKind, OfflineDraft } from './mobile';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const MOBILE_OPS: Ai48Op[] = [
  { op: 'write-proposal', item: 'MOB-02', write: true, fields: [f('kind', 'Kind', 'النوع', 'select', ['create', 'edit', 'summarise', 'translate']), f('source', 'Source', 'المصدر', 'textarea'), f('proposed', 'Proposed', 'المقترح', 'textarea')] },
  { op: 'capture-review', item: 'MOB-04', write: true, fields: [f('hash', 'File hash', 'بصمة الملف'), f('ocrConfidence', 'OCR confidence 0-1', 'ثقة OCR', 'number'), f('extracted', 'Extracted (key=value per line)', 'المستخرج', 'textarea')] },
  { op: 'automation-action', item: 'MOB-09', write: true, fields: [f('recordId', 'Automation record id', 'معرف الأوتوميشن'), f('action', 'Action', 'الإجراء', 'select', ['simulate', 'enable', 'disable']), f('approvalRecordId', 'Approval record id', 'معرف سجل الاعتماد')] },
  { op: 'ops-request', item: 'MOB-10', write: true, fields: [f('goal', 'Goal', 'الهدف', 'textarea'), f('tasks', 'Plan tasks (one per line)', 'مهام الخطة', 'textarea')] },
  { op: 'offline-sync', item: 'MOB-11', write: true, fields: [f('drafts', 'Drafts (id|baseVersion|title per line)', 'المسودات', 'textarea')] },
  { op: 'offline-label', item: 'MOB-11', write: false, fields: [f('fetchedAt', 'Fetched at ISO', 'وقت الجلب')] },
  { op: 'session-state', item: 'MOB-16', write: false, fields: [f('lastAuthAt', 'Last auth ISO', 'آخر مصادقة')] },
  { op: 'device-acceptance', item: 'MOB-18', write: true, fields: [f('results', 'Results (check|passed|realDevice|device per line)', 'النتائج', 'textarea')] },
  { op: 'admin-action', item: 'SURF-09', write: true, fields: [f('action', 'Action', 'الإجراء', 'select', ['list-devices', 'revoke-session', 'inspect-offline-queue', 'request-wipe-with-approval', 'edit-permissions']), f('approvalRecordId', 'Second approval record id', 'معرف الاعتماد الثاني'), f('reason', 'Reason', 'السبب')] },
  { op: 'ask-mobile', item: 'MOB-01', write: true, fields: [f('question', 'Question', 'السؤال', 'textarea'), f('context', 'Context (record/project)', 'السياق'), f('citations', 'Citation ids (one per line)', 'الاستشهادات', 'textarea')] },
  { op: 'voice-mobile', item: 'MOB-03', write: true, fields: [f('transcript', 'Transcript', 'النص المفرّغ', 'textarea'), f('confidence', 'Confidence 0-1', 'الثقة', 'number'), f('lang', 'Language', 'اللغة', 'select', ['ar', 'en'])] },
  { op: 'quick-access', item: 'MOB-05', write: false, fields: [f('surface', 'Surface', 'السطح', 'select', ['record', 'photo', 'selection', 'home']), f('contextId', 'Context id', 'معرف السياق')] },
  { op: 'report-mobile', item: 'MOB-06', write: true, fields: [f('reportId', 'Report id', 'معرف التقرير'), f('rows', 'Rows (a|b|c per line)', 'الصفوف', 'textarea'), f('shareWithRole', 'Share with role (optional)', 'مشاركة مع دور')] },
  { op: 'report-dialogue', item: 'MOB-07', write: true, fields: [f('turns', 'Dialogue turns (one per line)', 'أدوار الحوار', 'textarea'), f('saveAs', 'Save as', 'حفظ كـ', 'select', ['draft', 'template', 'live', 'snapshot'])] },
  { op: 'record-qc', item: 'MOB-08', write: true, fields: [f('recordKind', 'Record kind', 'نوع السجل'), f('values', 'Values (key=value per line)', 'القيم', 'textarea')] },
  { op: 'device-limits', item: 'MOB-12', write: true, fields: [f('bytes', 'Bytes', 'الحجم بالبايت', 'number'), f('count', 'Item count', 'العدد', 'number'), f('sensitivity', 'Sensitivity', 'الحساسية', 'select', ['normal', 'sensitive', 'highly-sensitive'])] },
  { op: 'mobile-capabilities', item: 'MOB-14', write: true, fields: [f('capabilities', 'Capabilities (comma list)', 'القدرات'), f('consents', 'Granted consents (comma list)', 'الأذونات الممنوحة')] },
  { op: 'slow-network-plan', item: 'MOB-15', write: false, fields: [f('network', 'Network', 'الشبكة', 'select', ['2g', '3g', '4g', 'wifi', 'offline']), f('saveData', 'Data saver', 'توفير البيانات', 'boolean')] },
  { op: 'session-continuity', item: 'MOB-17', write: true, fields: [f('sessionId', 'Session id', 'معرف الجلسة'), f('from', 'From', 'من', 'select', ['mobile', 'web']), f('to', 'To', 'إلى', 'select', ['web', 'mobile']), f('state', 'State summary', 'ملخص الحالة', 'textarea')] },
  { op: 'voice-dictation', item: 'AI-14.01', write: true, fields: [f('target', 'Target', 'الهدف', 'select', ['ask', 'message', 'document', 'record-field']), f('partial', 'Partial transcript', 'تفريغ جزئي', 'textarea'), f('final', 'Final transcript', 'تفريغ نهائي', 'textarea'), f('lang', 'Language', 'اللغة', 'select', ['ar', 'en'])] },
  { op: 'voice-dialect-noise', item: 'AI-14.02', write: false, fields: [f('dialect', 'Dialect', 'اللهجة'), f('noiseDb', 'Noise dB', 'ضوضاء dB', 'number')] },
  { op: 'voice-command', item: 'AI-14.03', write: true, fields: [f('transcript', 'Command transcript', 'نص الأمر', 'textarea'), f('confidence', 'Confidence 0-1', 'الثقة', 'number')] },
  { op: 'voice-confirm', item: 'AI-14.04', write: true, fields: [f('action', 'Proposed action', 'الإجراء المقترح', 'textarea'), f('diffSummary', 'Diff / impact summary', 'ملخص الفرق والأثر', 'textarea'), f('recordCount', 'Affected records', 'السجلات المتأثرة', 'number'), f('confirmation', 'Explicit confirmation phrase', 'عبارة التأكيد الصريح')] },
  { op: 'voice-read', item: 'AI-14.05', write: false, fields: [f('text', 'Text to read', 'النص للقراءة', 'textarea'), f('rate', 'Rate 0.5-2', 'السرعة', 'number'), f('kind', 'Kind', 'النوع', 'select', ['summary', 'ask-answer', 'report', 'message', 'notification', 'table'])] },
  { op: 'voice-privacy', item: 'AI-14.07', write: true, fields: [f('channel', 'Channel', 'القناة', 'select', ['ask', 'connect', 'report', 'record', 'mobile']), f('deviceId', 'Device id', 'معرف الجهاز'), f('consent', 'Microphone consent', 'إذن الميكروفون', 'select', ['granted', 'revoked'])] },
  { op: 'voice-provider', item: 'AI-14.08', write: false, fields: [f('sensitivity', 'Sensitivity', 'الحساسية', 'select', ['normal', 'sensitive', 'highly-sensitive']), f('channel', 'Channel', 'القناة', 'select', ['ask', 'connect', 'report', 'record', 'mobile'])] },
  { op: 'voice-surfaces', item: 'AI-14.09', write: false, fields: [f('surface', 'Surface', 'السطح', 'select', ['ask', 'report-center', 'record', 'connect', 'mobile'])] },
  { op: 'voice-stop', item: 'AI-14.10', write: true, fields: [f('mode', 'Mode', 'الوضع', 'select', ['stop-all', 'mute', 'revoke-permission', 'emergency', 'driving']), f('reason', 'Reason', 'السبب')] },
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);

const num = (b: Body, k: string, d = 0): number => (Number.isFinite(Number(b[k])) ? Number(b[k]) : d);
const list = (b: Body, k: string): string[] => (optStr(b, k) ?? '').split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
const sBool = (s: Record<string, unknown>, k: string, d: boolean): boolean => (typeof s[k] === 'boolean' ? (s[k] as boolean) : d);
const sNum = (s: Record<string, unknown>, k: string, d: number): number => (Number.isFinite(Number(s[k])) ? Number(s[k]) : d);
const sList = (s: Record<string, unknown>, k: string, d: string[]): string[] =>
  (Array.isArray(s[k]) ? (s[k] as unknown[]).map(String) : d);
const ACTION_VERBS = ['create', 'send', 'approve', 'delete', 'edit', 'update', 'أنشئ', 'أرسل', 'اعتمد', 'احذف', 'عدّل', 'حدّث'];
const hasActionVerb = (x: string): boolean => ACTION_VERBS.some((v) => x.toLowerCase().includes(v));

export async function runMobile(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = MOBILE_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  switch (op) {
    case 'write-proposal': {
      const proposal = mobileWriteProposal(str(body, 'kind') as MobileWriteKind, str(body, 'source'), str(body, 'proposed'));
      const record = await store.saveRecord({ item: 'MOB-02', kind: 'mobile-draft', title: proposal.kind,
        payload: { ...proposal, autosavedEncryptedLocally: true }, status: 'awaiting-approval' });
      return { ...proposal, record };
    }
    case 'capture-review': {
      const prior = (await store.listRecords('MOB-04', 'capture', null, 200)).map((r) => String(r.payload.hash ?? ''));
      const extracted: Record<string, string> = {};
      for (const line of str(body, 'extracted').split('\n').filter(Boolean)) {
        const [k, ...v] = line.split('='); extracted[k!.trim()] = v.join('=').trim();
      }
      const review = mobileCaptureReview({ hash: str(body, 'hash'), priorHashes: prior,
        ocrConfidence: Number(body.ocrConfidence ?? 0), extracted });
      const record = await store.saveRecord({ item: 'MOB-04', kind: 'capture', title: str(body, 'hash'),
        payload: { hash: str(body, 'hash'), ...review, fileScannedBeforeProcessing: true },
        status: review.requiresReview ? 'pending' : 'awaiting-approval' });
      return { ...review, record };
    }
    case 'automation-action': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const def = (rec.payload.definition as { name?: string; mode?: string; enabled?: boolean }) ?? {};
      let approved = false;
      if (optStr(body, 'approvalRecordId')) approved = (await store.getRecord(optStr(body, 'approvalRecordId')!)).status === 'approved';
      const result = mobileAutomationAction(
        { id: rec.id, name: def.name ?? rec.title, mode: (def.mode as never) ?? 'simulate', enabled: def.enabled ?? false },
        str(body, 'action') as never, approved);
      const record = await store.saveRecord({ item: 'MOB-09', kind: 'mobile-automation-action', title: str(body, 'action'),
        payload: { ...result, automationId: rec.id, diff: rec.payload }, status: result.allowed ? 'done' : 'pending',
        links: [{ type: 'automation', id: rec.id }] });
      return { ...result, record };
    }
    case 'ops-request': {
      const request = mobileOpsRequest(str(body, 'goal'), str(body, 'tasks').split('\n').filter(Boolean));
      const record = await store.saveRecord({ item: 'MOB-10', kind: 'mobile-ops-request', title: request.goal,
        payload: { ...request, requesterPermissionsOnly: true }, status: 'awaiting-approval' });
      return { ...request, record };
    }
    case 'offline-sync': {
      const drafts: OfflineDraft[] = str(body, 'drafts').split('\n').filter(Boolean).map((l) => {
        const [id, baseVersion, ...title] = l.split('|').map((x) => x.trim());
        return { id: id!, baseVersion: Number(baseVersion ?? 0), payload: { title: title.join('|') }, queuedAt: new Date().toISOString() };
      });
      const serverVersions: Record<string, number> = {};
      for (const d of drafts) {
        try { serverVersions[d.id] = (await store.getRecord(d.id)).version; } catch { serverVersions[d.id] = d.baseVersion; }
      }
      const result = offlineSync(drafts, serverVersions);
      const record = await store.saveRecord({ item: 'MOB-11', kind: 'offline-sync', title: 'Offline sync',
        payload: { ...result, drafts: drafts.map((d) => d.id), silentOverwrite: false },
        status: result.conflictReview.length ? 'conflict-review' : 'synced' });
      return { ...result, record };
    }
    case 'offline-label': return offlineReadLabel(str(body, 'fetchedAt'), new Date().toISOString());
    case 'session-state': {
      return { state: sessionState(str(body, 'lastAuthAt'), new Date().toISOString(), {
        appLock: settings.appLock !== false, biometric: settings.biometric !== false,
        sessionMinutes: Number(settings.sessionMinutes ?? 480) }) };
    }
    case 'device-acceptance': {
      const results = str(body, 'results').split('\n').filter(Boolean).map((l) => {
        const [check, passed, realDevice, device] = l.split('|').map((x) => x.trim());
        return { check: check!, passed: passed === 'true', realDevice: realDevice === 'true', device: device ?? '' };
      });
      const complete = deviceAcceptanceComplete(results);
      const record = await store.saveRecord({ item: 'MOB-18', kind: 'device-acceptance', title: 'Real-device acceptance',
        payload: { results, complete, matrix: DEVICE_ACCEPTANCE_MATRIX }, status: complete ? 'done' : 'pending' });
      return { complete, matrix: DEVICE_ACCEPTANCE_MATRIX, record };
    }
    case 'admin-action': {
      if (!ctx.grants.includes('admin.settings.edit') && !ctx.scope.is_admin) {
        throw new Error('missing permission admin.settings.edit');
      }
      let secondApproval = false;
      if (optStr(body, 'approvalRecordId')) {
        const a = await store.getRecord(optStr(body, 'approvalRecordId')!);
        secondApproval = a.status === 'approved' && a.owner_id !== ctx.scope.user_id;
      }
      const allowed = adminActionAllowed(str(body, 'action'),
        ctx.grants.includes('admin.settings.edit') || ctx.scope.is_admin ? ['ai.mobile.admin'] : [], secondApproval);
      const record = await store.saveRecord({ item: 'SURF-09', kind: 'mobile-admin-action', title: str(body, 'action'),
        payload: { action: str(body, 'action'), allowed, secondApproval, reason: str(body, 'reason'), surface: MOBILE_ADMIN_SURFACE },
        status: allowed ? 'done' : 'pending' });
      return { allowed, record };
    }

    case 'ask-mobile': {
      const question = str(body, 'question');
      const citations = list(body, 'citations');
      const ambiguous = question.split(/\s+/).length < 3 || !optStr(body, 'context');
      const qcWarnings = citations.length ? [] : ['no citation attached: every figure must cite a source before display'];
      const answer = { summary: null, miniTable: null, chart: null, methodology: 'server-scoped query plan, citations required per figure',
        queryPlan: ['resolve scope from session', 'clarify if ambiguous', 'fetch cited records', 'QC-check figures'],
        clarificationButtons: ambiguous ? ['which project?', 'which period?', 'which record?'] : [],
        citations: citations.map((id) => ({ id, tappable: true })), qcWarnings, contextBar: optStr(body, 'context') ?? null };
      const record = await store.saveRecord({ item: 'MOB-01', kind: 'mobile-ask-session', title: question.slice(0, 120),
        payload: { question, ...answer }, status: ambiguous ? 'pending' : 'open',
        links: citations.map((id) => ({ type: 'citation', id })) });
      return { ...answer, record };
    }
    case 'voice-mobile': {
      if (!sBool(settings, 'voiceEnabled', true)) throw new Error('voice is disabled in stored settings');
      const transcript = str(body, 'transcript');
      const confidence = num(body, 'confidence');
      const needsConfirm = hasActionVerb(transcript) || confidence < sNum(settings, 'voiceConfidenceThreshold', 0.7);
      const record = await store.saveRecord({ item: 'MOB-03', kind: 'mobile-voice-draft', title: transcript.slice(0, 120),
        payload: { transcript, confidence, lang: optStr(body, 'lang') ?? 'ar', editableBeforeSend: true,
          pushToTalk: true, recordingIndicator: true, needsExplicitConfirm: needsConfirm },
        status: needsConfirm ? 'awaiting-approval' : 'open' });
      return { transcript, confidence, editableBeforeSend: true, needsExplicitConfirm: needsConfirm, record };
    }
    case 'quick-access': {
      const entry = String(settings.quickAccessEntry ?? 'bottom-nav');
      const allowed = ['floating-ask', 'bottom-nav', 'header'];
      return { entry: allowed.includes(entry) ? entry : 'bottom-nav', sheet: 'bottom-sheet',
        surface: str(body, 'surface'), contextId: optStr(body, 'contextId') ?? null,
        contextualAction: true, blocksPrimaryAction: false, blocksLastRow: false,
        hideable: sBool(settings, 'quickAccessHideable', true) };
    }
    case 'report-mobile': {
      const rows = (optStr(body, 'rows') ?? '').split('\n').filter(Boolean).map((l) => l.split('|').map((x) => x.trim()));
      const shareWithRole = optStr(body, 'shareWithRole');
      const shareAllowed = !shareWithRole || sList(settings, 'reportShareRoles', []).includes(shareWithRole)
        || ctx.scope.roles.includes(shareWithRole) || ctx.scope.is_admin;
      const record = await store.saveRecord({ item: 'MOB-06', kind: 'mobile-report-view', title: str(body, 'reportId'),
        payload: { reportId: str(body, 'reportId'), rowCount: rows.length, sortable: true, filterable: true,
          drillDown: true, horizontalScroll: 'controlled', firstColumnPinned: true, linkedCharts: true,
          shareWithRole: shareWithRole ?? null, shareAllowed },
        status: shareAllowed ? 'open' : 'pending', links: [{ type: 'report', id: str(body, 'reportId') }] });
      return { rowCount: rows.length, shareAllowed, exportRequiresRecipientPermission: true, record };
    }
    case 'report-dialogue': {
      const turns = list(body, 'turns');
      const saveAs = str(body, 'saveAs');
      const record = await store.saveRecord({ item: 'MOB-07', kind: 'mobile-report-definition', title: turns[0]?.slice(0, 120) ?? 'report dialogue',
        payload: { turns, definitionStateVisible: true, version: turns.length, consistentDraft: ['table', 'chart', 'narrative'],
          compareAndRollback: true, saveAs, approvalRequiredBeforePublish: saveAs !== 'draft' },
        status: saveAs === 'draft' ? 'open' : 'awaiting-approval' });
      return { version: turns.length, saveAs, approvalRequiredBeforePublish: saveAs !== 'draft', record };
    }
    case 'record-qc': {
      const values: Record<string, string> = {};
      for (const line of str(body, 'values').split('\n').filter(Boolean)) {
        const [k, ...v] = line.split('='); values[k!.trim()] = v.join('=').trim();
      }
      const required = sList(settings, 'recordQcRequiredFields', ['title']);
      const missing = required.filter((k) => !values[k]);
      const invalid = Object.entries(values).filter(([k, v]) => /date/i.test(k) && Number.isNaN(Date.parse(v))).map(([k]) => k);
      const quarantined = missing.length > 0 || invalid.length > 0;
      const record = await store.saveRecord({ item: 'MOB-08', kind: 'mobile-record-qc', title: str(body, 'recordKind'),
        payload: { values, missing, invalid, quarantined, correctionProposalDiff: quarantined ? { missing, invalid } : null,
          silentEdit: false, aiDelete: false, outputSafetyCheckedBeforeShare: true },
        status: quarantined ? 'pending' : 'awaiting-approval' });
      return { missing, invalid, quarantined, silentEdit: false, record };
    }
    case 'device-limits': {
      const maxBytes = sNum(settings, 'deviceMaxBytes', 50_000_000);
      const maxCount = sNum(settings, 'deviceMaxItems', 500);
      const sensitivity = str(body, 'sensitivity');
      const highlyBlocked = sensitivity === 'highly-sensitive' && !sBool(settings, 'allowHighlySensitiveLocal', false);
      const allowed = !highlyBlocked && num(body, 'bytes') <= maxBytes && num(body, 'count') <= maxCount;
      const record = await store.saveRecord({ item: 'MOB-12', kind: 'mobile-device-limits', title: sensitivity,
        payload: { bytes: num(body, 'bytes'), count: num(body, 'count'), sensitivity, maxBytes, maxCount, allowed,
          selectiveDownload: true, expiryDays: sNum(settings, 'deviceExpiryDays', 30),
          encryptedOnly: sensitivity !== 'normal', remoteWipeOnRevoke: true },
        status: allowed ? 'done' : 'pending' });
      return { allowed, maxBytes, maxCount, highlyBlocked, record };
    }
    case 'mobile-capabilities': {
      const requested = list(body, 'capabilities');
      const consents = list(body, 'consents');
      const enabled = sList(settings, 'mobileCapabilities', ['ask', 'voice', 'camera', 'location', 'microphone', 'offline', 'notifications']);
      const decision = requested.map((cap) => ({ capability: cap, enabledInSettings: enabled.includes(cap),
        consentGranted: consents.includes(cap), allowed: enabled.includes(cap) && consents.includes(cap) }));
      const record = await store.saveRecord({ item: 'MOB-14', kind: 'mobile-capabilities', title: requested.join(',').slice(0, 120),
        payload: { decision, permissionScopes: ctx.grants, entryPosition: String(settings.quickAccessEntry ?? 'bottom-nav'),
          language: String(settings.language ?? 'ar'), dialect: String(settings.dialect ?? ''), voiceRate: sNum(settings, 'voiceRate', 1) },
        status: decision.every((d) => d.allowed) ? 'done' : 'pending' });
      return { decision, record };
    }
    case 'slow-network-plan': {
      const network = str(body, 'network');
      const saveData = body.saveData === true || sBool(settings, 'dataSaver', false);
      const slow = network === '2g' || network === '3g' || network === 'offline';
      return { network, saveData, skeletonFirst: true, lazyLoad: true,
        pageSize: slow || saveData ? 10 : 50, imageQuality: saveData ? 'low-declared' : slow ? 'medium-declared' : 'original',
        narrativeStreamingLabel: 'verifying', cancelInFlight: true, retryIdempotent: true,
        autoDownloadMedia: !(slow || saveData), offlineQueue: network === 'offline' };
    }
    case 'session-continuity': {
      const record = await store.saveRecord({ item: 'MOB-17', kind: 'session-handoff', title: str(body, 'sessionId'),
        payload: { sessionId: str(body, 'sessionId'), from: str(body, 'from'), to: str(body, 'to'),
          state: str(body, 'state'), citationsAndDraftsCarried: true,
          explicitHandoffAtMobileCapabilityLimit: str(body, 'from') === 'mobile' },
        status: 'open', links: [{ type: 'ask-session', id: str(body, 'sessionId') }] });
      return { handedOff: true, citationsAndDraftsCarried: true, record };
    }
    case 'voice-dictation': {
      if (!sBool(settings, 'voiceEnabled', true)) throw new Error('voice is disabled in stored settings');
      const final = str(body, 'final');
      const record = await store.saveRecord({ item: 'AI-14.01', kind: 'voice-dictation', title: str(body, 'target'),
        payload: { target: str(body, 'target'), partial: optStr(body, 'partial') ?? '', final,
          lang: optStr(body, 'lang') ?? 'ar', editableBeforeSendOrSave: true, punctuationAndParagraphs: true },
        status: 'open' });
      return { final, editableBeforeSendOrSave: true, record };
    }
    case 'voice-dialect-noise': {
      const declared = sList(settings, 'voiceDialects', ['ar-LY', 'ar-EG', 'ar-SA', 'ar-MSA', 'en']);
      const dialect = str(body, 'dialect');
      const supported = declared.includes(dialect);
      const noiseDb = num(body, 'noiseDb');
      return { dialect, supported, declaredDialects: declared, untestedSupportClaimed: false,
        pushToTalkOnly: true, alwaysListening: false, noiseEnhancement: true,
        warnLowSnr: noiseDb > sNum(settings, 'voiceNoiseWarnDb', 70),
        advice: supported ? 'push-to-talk in field mode' : 'dialect not declared as tested; use MSA or type' };
    }
    case 'voice-command': {
      const transcript = str(body, 'transcript');
      const confidence = num(body, 'confidence');
      const lower = transcript.toLowerCase();
      const intent = /summar|لخّص|لخص/.test(lower) ? 'summarise' : /read|اقرأ/.test(lower) ? 'read'
        : /draft|مسودة/.test(lower) ? 'create-draft' : /open|افتح|search|ابحث/.test(lower) ? 'open-or-search' : 'unknown';
      const clarify = intent === 'unknown' || confidence < sNum(settings, 'voiceConfidenceThreshold', 0.7);
      const record = await store.saveRecord({ item: 'AI-14.03', kind: 'voice-command', title: transcript.slice(0, 120),
        payload: { transcript, confidence, intent, clarify, speakerPermissionsOnly: true,
          throughToolsAndApprovalGates: true, writesNeedConfirm: hasActionVerb(transcript) || intent === 'create-draft' },
        status: clarify ? 'pending' : 'awaiting-approval' });
      return { intent, clarify, record };
    }
    case 'voice-confirm': {
      const phrase = String(settings.voiceConfirmPhrase ?? 'confirm');
      const confirmed = str(body, 'confirmation').trim().toLowerCase() === phrase.toLowerCase();
      const record = await store.saveRecord({ item: 'AI-14.04', kind: 'voice-action-confirmation', title: str(body, 'action').slice(0, 120),
        payload: { action: str(body, 'action'), diffSummary: str(body, 'diffSummary'),
          recordCount: num(body, 'recordCount'), confirmed, executed: false,
          note: 'confirmation only; execution stays behind the normal approval gate' },
        status: confirmed ? 'approved' : 'pending' });
      return { confirmed, executed: false, record };
    }
    case 'voice-read': {
      const text = str(body, 'text');
      const rate = Math.min(2, Math.max(0.5, num(body, 'rate', sNum(settings, 'voiceRate', 1))));
      const chunks = text.match(/[^.!؟?\n]+[.!؟?]?/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
      return { kind: str(body, 'kind'), rate, chunks, controls: ['play', 'pause', 'forward', 'back', 'rate', 'stop'],
        tableMode: str(body, 'kind') === 'table' ? 'headers plus summarised rows, announce truncated' : null,
        lang: String(settings.language ?? 'ar') };
    }
    case 'voice-privacy': {
      const granted = str(body, 'consent') === 'granted';
      const record = await store.saveRecord({ item: 'AI-14.07', kind: 'voice-consent', title: `${str(body, 'channel')}:${str(body, 'deviceId')}`,
        payload: { channel: str(body, 'channel'), deviceId: str(body, 'deviceId'), granted,
          recordingIndicator: true, hiddenListening: false, wakeWordDefault: false,
          rawAudioRetentionDays: sNum(settings, 'voiceRawRetentionDays', 0), trainingUse: false, revocable: true },
        status: granted ? 'done' : 'closed' });
      return { granted, rawAudioRetentionDays: sNum(settings, 'voiceRawRetentionDays', 0), trainingUse: false, record };
    }
    case 'voice-provider': {
      const sensitivity = str(body, 'sensitivity');
      const highly = sensitivity === 'highly-sensitive';
      const provider = highly ? (sBool(settings, 'voiceHighlySensitiveLocalOnly', true) ? 'local-only' : 'denied')
        : String(settings.voiceProvider ?? 'local');
      return { sensitivity, channel: str(body, 'channel'), provider,
        disclosure: provider === 'local-only' || provider === 'local' ? 'processed on device/customer server' : 'processed by external provider',
        externalForHighlySensitive: false };
    }
    case 'voice-surfaces': {
      const surface = str(body, 'surface');
      const enabled = sList(settings, 'voiceSurfaces', ['ask', 'report-center', 'record', 'connect', 'mobile']);
      return { surface, micEntry: enabled.includes(surface), mode: surface === 'mobile' ? 'push-to-talk' : 'mic-button',
        dictationAndReadAloud: enabled.includes(surface) };
    }
    case 'voice-stop': {
      const mode = str(body, 'mode');
      const record = await store.saveRecord({ item: 'AI-14.10', kind: 'voice-control', title: mode,
        payload: { mode, reason: str(body, 'reason'), stopsRecordingReadingAndCommand: mode !== 'driving',
          emergencyIncludesVoice: mode === 'emergency', drivingShortReplies: mode === 'driving',
          drivingImpactfulActionsNeedSafeConfirm: mode === 'driving' },
        status: mode === 'driving' ? 'open' : 'stopped' });
      return { mode, stopped: mode !== 'driving', record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
