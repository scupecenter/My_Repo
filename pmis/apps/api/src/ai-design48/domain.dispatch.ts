import {
  coverageGaps, diffClauses, duplicateInvoices, obligationAlerts, ocrLanguage,
  ocrReview, parseSpatialQuery, photoQc, resourceConflicts, riskFollowUps,
  scheduleProposal, syncDecision, threeWayMatch,
} from './domain';
import type { Clause, Obligation, OcrWord, PhotoMeta, ProcLine } from './domain';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const DOMAIN_OPS: Ai48Op[] = [
  { op: 'diff-clauses', item: 'AI-06.02', write: true, fields: [f('contractId', 'Contract id', 'معرف العقد'), f('before', 'Before (key|text|value|date per line)', 'قبل (مفتاح|نص|قيمة|تاريخ)', 'textarea'), f('after', 'After (key|text|value|date per line)', 'بعد', 'textarea')] },
  { op: 'obligation-alerts', item: 'AI-06.03', write: true, fields: [f('contractId', 'Contract id', 'معرف العقد'), f('kind', 'Kind', 'النوع', 'select', ['expiry', 'renewal', 'guarantee', 'payment']), f('dueAt', 'Due date ISO', 'تاريخ الاستحقاق'), f('approvalRecordId', 'Approval record id', 'معرف سجل الاعتماد')] },
  { op: 'ocr-review', item: 'AI-06.06', write: true, fields: [f('documentId', 'Document id', 'معرف المستند'), f('words', 'Words (text|confidence per line)', 'الكلمات (نص|ثقة)', 'textarea')] },
  { op: 'photo-qc', item: 'AI-08.02', write: true, fields: [f('hash', 'Photo hash', 'بصمة الصورة'), f('lat', 'Latitude', 'خط العرض', 'number'), f('lng', 'Longitude', 'خط الطول', 'number'), f('takenAt', 'Taken at ISO', 'وقت الالتقاط'), f('taskId', 'Visit task id', 'معرف مهمة الزيارة')] },
  { op: 'spatial-query', item: 'AI-08.03', write: true, fields: [f('text', 'Spatial question', 'سؤال مكاني', 'textarea'), f('region', 'Region id', 'معرف المنطقة', 'number')] },
  { op: 'coverage-gaps', item: 'AI-08.04', write: true, fields: [f('region', 'Region id', 'معرف المنطقة', 'number')] },
  { op: 'sync-decision', item: 'AI-08.05', write: true, fields: [f('localVersion', 'Local version', 'الإصدار المحلي', 'number'), f('serverVersion', 'Server version', 'إصدار الخادم', 'number')] },
  { op: 'schedule-proposal', item: 'AI-09.01', write: true, fields: [f('tasks', 'Tasks (id|days|dependsOn csv|resource per line)', 'المهام', 'textarea'), f('startAt', 'Start ISO', 'البدء')] },
  { op: 'resource-conflicts', item: 'AI-09.03', write: true, fields: [f('bookings', 'Bookings (resource|task|from|to|skill per line)', 'الحجوزات', 'textarea')] },
  { op: 'risk-follow-ups', item: 'AI-09.05', write: true, fields: [f('riskId', 'Risk id', 'معرف الخطر'), f('linked', 'Linked (type:id csv)', 'الروابط'), f('nextReviewAt', 'Next review ISO', 'المراجعة التالية')] },
  { op: 'three-way-match', item: 'AI-10.02', write: true, fields: [f('order', 'Order (item|qty|amount per line)', 'الطلب', 'textarea'), f('receipt', 'Receipt', 'الاستلام', 'textarea'), f('invoice', 'Invoice', 'الفاتورة', 'textarea')] },
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`missing number ${k}`); return v; };
const lines = (b: Body, k: string): string[][] => str(b, k).split('\n').filter(Boolean).map((l) => l.split('|').map((x) => x.trim()));
const clauses = (b: Body, k: string): Clause[] => lines(b, k).map(([key, text, value, date]) =>
  ({ key: key!, text: text ?? '', value: value ? Number(value) : undefined, date: date || undefined }));
const proc = (b: Body, k: string): ProcLine[] => lines(b, k).map(([item, qty, amount]) =>
  ({ item: item!, qty: Number(qty ?? 0), amount: Number(amount ?? 0) }));

export async function runDomain(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = DOMAIN_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, 'edit');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'done',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt });
  switch (op) {
    case 'diff-clauses': {
      const diff = diffClauses(clauses(body, 'before'), clauses(body, 'after'));
      const record = await save('contract-diff', str(body, 'contractId'),
        { diff, interpretation: 'AI summary is interpretation, not contractual truth' }, 'pending',
        [{ type: 'contract', id: str(body, 'contractId') }]);
      return { diff, record };
    }
    case 'obligation-alerts': {
      let approved = false;
      if (optStr(body, 'approvalRecordId')) approved = (await store.getRecord(optStr(body, 'approvalRecordId')!)).status === 'approved';
      const obligation: Obligation = { id: str(body, 'contractId'), contractId: str(body, 'contractId'),
        kind: str(body, 'kind') as Obligation['kind'], dueAt: str(body, 'dueAt'), approved, ownerId: ctx.scope.user_id };
      const alerts = obligationAlerts([obligation], new Date().toISOString(), Number(settings.obligationWarnDays ?? 30));
      const record = await save('obligation', `${obligation.kind} ${obligation.contractId}`,
        { obligation, alerts }, approved ? 'active' : 'awaiting-approval',
        [{ type: 'contract', id: obligation.contractId }], obligation.dueAt);
      if (approved && alerts.length) await store.notify(record.id, ctx.scope.user_id, 'Contract obligation due', record.title, '/ai/design48/domain');
      return { alerts, approved, record };
    }
    case 'ocr-review': {
      const words: OcrWord[] = lines(body, 'words').map(([text, confidence]) =>
        ({ text: text!, confidence: Number(confidence ?? 0), bbox: [0, 0, 0, 0] }));
      const review = ocrReview(words, Number(settings.ocrConfidenceThreshold ?? 0.85));
      const record = await save('ocr-review', str(body, 'documentId'),
        { ...review, language: ocrLanguage(review.text), originalIsReference: true },
        review.uncertain.length ? 'pending' : 'done', [{ type: 'document', id: str(body, 'documentId') }]);
      return { ...review, language: ocrLanguage(review.text), record };
    }
    case 'photo-qc': {
      const prior = (await store.listRecords('AI-08.02', 'photo-qc', null, 200))
        .map((r) => r.payload.photo as PhotoMeta).filter(Boolean);
      const photo: PhotoMeta = { id: str(body, 'hash'), hash: str(body, 'hash'),
        gps: { lat: num(body, 'lat'), lng: num(body, 'lng') }, takenAt: str(body, 'takenAt'),
        width: 0, height: 0, exifKeys: ['GPSLatitude', 'GPSLongitude', 'DateTimeOriginal'] };
      const qc = photoQc(photo, prior, { lat: photo.gps!.lat, lng: photo.gps!.lng, at: photo.takenAt! });
      const record = await save('photo-qc', photo.hash, { photo, ...qc, exifStripped: qc.stripExif },
        qc.issues.length ? 'pending' : 'done',
        optStr(body, 'taskId') ? [{ type: 'task', id: optStr(body, 'taskId')! }] : []);
      return { ...qc, record };
    }
    case 'spatial-query': {
      const plan = parseSpatialQuery(str(body, 'text'));
      const aggregate = await store.siteAggregate(optStr(body, 'region') ? num(body, 'region') : null);
      const record = await save('spatial-query', str(body, 'text').slice(0, 120), { plan, aggregate });
      return { plan, aggregate, record };
    }
    case 'coverage-gaps': {
      const aggregate = await store.siteAggregate(optStr(body, 'region') ? num(body, 'region') : null);
      const total = Number(aggregate.total ?? 0); const located = Number(aggregate.located ?? 0);
      const gaps = coverageGaps([{ id: 'located', covered: located > 0 }, { id: 'unlocated', covered: located >= total }],
        String(settings.coverageSource ?? 'sites table'));
      const record = await save('coverage', 'Coverage gaps', { aggregate, ...gaps, asOf: aggregate.as_of });
      return { aggregate, ...gaps, record };
    }
    case 'sync-decision': {
      const decision = syncDecision(
        { version: num(body, 'localVersion'), updatedAt: new Date().toISOString() },
        { version: num(body, 'serverVersion'), updatedAt: new Date().toISOString() });
      const record = await save('field-sync', decision, { decision }, decision === 'conflict-review' ? 'conflict-review' : 'synced');
      return { decision, record };
    }
    case 'schedule-proposal': {
      const tasks = lines(body, 'tasks').map(([id, days, deps, resource]) =>
        ({ id: id!, durationDays: Number(days ?? 1), dependsOn: deps ? deps.split(',').map((x) => x.trim()).filter(Boolean) : [], resource: resource ?? '' }));
      const proposal = scheduleProposal(tasks, str(body, 'startAt'));
      const record = await save('schedule-proposal', 'Schedule proposal',
        { proposal, constraints: ['dependencies', 'resources', 'calendar', 'site'], approval: 'human' }, 'awaiting-approval');
      return { proposal, record };
    }
    case 'resource-conflicts': {
      const bookings = lines(body, 'bookings').map(([resourceId, taskId, from, to, skill]) =>
        ({ resourceId: resourceId!, taskId: taskId!, from: from!, to: to!, skill: skill || undefined }));
      const conflicts = resourceConflicts(bookings);
      const record = await save('resource-conflicts', 'Resource conflicts', { bookings, conflicts },
        conflicts.length ? 'pending' : 'done');
      return { conflicts, record };
    }
    case 'risk-follow-ups': {
      const linked = str(body, 'linked').split(',').map((x) => { const [type, id] = x.split(':'); return { type: type!.trim(), id: (id ?? '').trim() }; });
      const followUps = riskFollowUps([{ riskId: str(body, 'riskId'), linked, ownerId: ctx.scope.user_id, nextReviewAt: str(body, 'nextReviewAt') }], new Date().toISOString());
      const record = await save('risk-follow-up', str(body, 'riskId'), { followUps, linked },
        followUps.length ? 'pending' : 'active', linked, str(body, 'nextReviewAt'));
      return { followUps, record };
    }
    case 'three-way-match': {
      const match = threeWayMatch(proc(body, 'order'), proc(body, 'receipt'), proc(body, 'invoice'), Number(settings.matchTolerance ?? 0.01));
      const record = await save('three-way-match', 'Three-way match',
        { ...match, duplicateInvoices: duplicateInvoices([]), aiApprovesPayment: false },
        match.matched ? 'done' : 'pending');
      return { ...match, record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
