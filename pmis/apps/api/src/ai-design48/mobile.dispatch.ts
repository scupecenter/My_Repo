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
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);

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
    default: throw new Error(`unknown operation ${op}`);
  }
}
