import { createHash } from 'node:crypto';
import {
  FOUNDATION_DEFAULTS, ToolRegistry, aiBackupPlan, backupDue, quarantineRecord,
  scanUntrusted, toolCallAllowed, trainingDataAllowed, trainingPath,
  translationPreserves, applyToneProfile,
} from './foundation';
import type { FoundationSettings, ToneProfile, ToolContract } from './foundation';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });

export const FOUNDATION_OPS: Ai48Op[] = [
  { op: 'scan-untrusted', item: 'AI-01.05', write: true, fields: [f('source', 'Source', 'المصدر', 'select', ['document', 'mail', 'tool-output', 'web']), f('text', 'Content', 'المحتوى', 'textarea')] },
  { op: 'quarantine-create', item: 'AI-04.04', write: true, fields: [f('recordType', 'Record type', 'نوع السجل'), f('recordId', 'Record id', 'معرف السجل'), f('reason', 'Reason', 'السبب', 'textarea'), f('project', 'Project code', 'رمز المشروع')] },
  { op: 'quarantine-decide', item: 'AI-04.04', write: true, fields: [f('recordId', 'Quarantine record id', 'معرف سجل الحجر'), f('decision', 'Decision', 'القرار', 'select', ['released', 'corrected', 'rejected']), f('reason', 'Reason', 'السبب', 'textarea')] },
  { op: 'quarantine-queue', item: 'AI-04.04', write: false, fields: [] },
  { op: 'tools-list', item: 'SYS-03', write: false, fields: [] },
  { op: 'tool-call-allowed', item: 'SYS-03', write: false, fields: [f('tool', 'Tool name', 'اسم الأداة'), f('origin', 'Origin', 'المنشأ', 'select', ['user', 'system-plan', 'retrieved-content'])] },
  { op: 'training-path', item: 'AI-11.01', write: true, fields: [] },
  { op: 'training-complete', item: 'AI-11.01', write: true, fields: [f('module', 'Module', 'الوحدة')] },
  { op: 'translation-check', item: 'AI-13.04', write: true, fields: [f('source', 'Source text', 'النص المصدر', 'textarea'), f('translated', 'Translated text', 'النص المترجم', 'textarea')] },
  { op: 'tone-apply', item: 'AI-13.05', write: true, fields: [f('profileId', 'Tone profile', 'ملف النبرة'), f('draft', 'Draft', 'المسودة', 'textarea')] },
  { op: 'backup-run', item: 'SEC-06', write: true, fields: [f('reason', 'Reason', 'السبب')] },
  { op: 'backup-due', item: 'SEC-06', write: false, fields: [] },
];

/** Server tool catalogue (SYS-03): one contract per real capability, permission = real grid grant. */
export const AI48_TOOLS: ToolContract[] = [
  { name: 'ai48.record.save', capability: 'Save a scoped AI record', effect: 'write', reversible: true, permission: 'ai.edit', maxRecords: 1, maxCostUnits: 1, requiresApproval: false },
  { name: 'ai48.record.transition', capability: 'Approve or close a scoped AI record', effect: 'write', reversible: true, permission: 'ai.approve', maxRecords: 1, maxCostUnits: 1, requiresApproval: true },
  { name: 'ai48.notify', capability: 'Notify a user through the unified centre', effect: 'write', reversible: false, permission: 'ai.edit', maxRecords: 1, maxCostUnits: 1, requiresApproval: true },
  { name: 'ai48.settings.read', capability: 'Read resolved hierarchical settings', effect: 'read', reversible: true, permission: 'ai.view', maxRecords: 1, maxCostUnits: 1, requiresApproval: false },
  { name: 'ai48.sites.aggregate', capability: 'RLS-scoped site aggregation', effect: 'read', reversible: true, permission: 'sites.view', maxRecords: 10000, maxCostUnits: 1, requiresApproval: false },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => {
  const v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`);
  return v.trim();
};
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);

export async function runFoundation(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const cfg = { ...FOUNDATION_DEFAULTS, ...settings } as FoundationSettings & Record<string, unknown>;
  const spec = FOUNDATION_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  switch (op) {
    case 'scan-untrusted': {
      const result = scanUntrusted({ source: str(body, 'source') as never, text: str(body, 'text') });
      const record = await store.saveRecord({ item: 'AI-01.05', kind: 'untrusted-scan', title: `Scan ${str(body, 'source')}`,
        payload: { ...result, textHash: createHash('sha256').update(str(body, 'text')).digest('hex') },
        status: result.injectionSuspected ? 'quarantined' : 'closed' });
      return { ...result, record };
    }
    case 'quarantine-create': {
      const q = quarantineRecord({ id: '', tenantId: 'default', recordType: str(body, 'recordType'),
        recordId: str(body, 'recordId'), reason: str(body, 'reason'), ownerId: ctx.scope.user_id,
        createdAt: new Date().toISOString() }, cfg);
      const record = await store.saveRecord({ item: 'AI-04.04', kind: 'quarantine',
        title: `${q.recordType} ${q.recordId}`, payload: { ...q }, project: optStr(body, 'project') ?? null,
        status: 'quarantined', dueAt: q.slaDueAt,
        links: [{ type: q.recordType, id: q.recordId }] });
      return { quarantine: q, visibleInOfficialReport: false, record };
    }
    case 'quarantine-decide': {
      if (!ctx.grants.includes('quality.approve') && !ctx.grants.includes('ai.approve') && !ctx.scope.is_admin) {
        throw new Error('missing permission quality.approve (or ai.approve)');
      }
      const record = await store.transition(str(body, 'recordId'), str(body, 'decision'), str(body, 'reason'),
        { decidedBy: ctx.scope.user_id, decidedAt: new Date().toISOString() });
      return { record };
    }
    case 'quarantine-queue': {
      const items = await store.listRecords('AI-04.04', 'quarantine', 'quarantined');
      return { items, escalations: items.filter((r) => r.due_at && new Date(r.due_at) < new Date()) };
    }
    case 'tools-list': {
      const registry = new ToolRegistry();
      for (const t of AI48_TOOLS) registry.register(t);
      return { tools: registry.list({ tenantId: 'default', userId: ctx.scope.user_id, permissions: ctx.grants }) };
    }
    case 'tool-call-allowed': {
      const tool = AI48_TOOLS.find((t) => t.name === str(body, 'tool'));
      if (!tool) throw new Error(`unregistered tool ${str(body, 'tool')}`);
      return { allowed: toolCallAllowed(str(body, 'origin') as never, tool,
        { tenantId: 'default', userId: ctx.scope.user_id, permissions: ctx.grants }), tool };
    }
    case 'training-path': {
      const role = ctx.scope.roles[0] ?? 'default';
      const catalogue = (cfg.trainingCatalogue as Record<string, string[]>) ?? { default: [] };
      const path = trainingPath(role, catalogue);
      const record = await store.saveRecord({ item: 'AI-11.01', kind: 'training-path', title: `Training ${role}`,
        payload: { ...path, dataAllowed: trainingDataAllowed('sandbox', cfg), productionAllowed: trainingDataAllowed('production', cfg) },
        status: 'active' });
      return { ...path, record };
    }
    case 'training-complete': {
      const record = await store.saveRecord({ item: 'AI-11.01', kind: 'training-completion',
        title: str(body, 'module'), payload: { module: str(body, 'module'), completedAt: new Date().toISOString() }, status: 'done' });
      return { record };
    }
    case 'translation-check': {
      const glossary = (cfg.glossary as Record<string, string>) ?? {};
      const result = translationPreserves(str(body, 'source'), str(body, 'translated'), glossary);
      const record = await store.saveRecord({ item: 'AI-13.04', kind: 'translation-check', title: 'Translation check',
        payload: { ...result, sourceHash: createHash('sha256').update(str(body, 'source')).digest('hex') },
        status: result.ok ? 'done' : 'pending' });
      return { ...result, record };
    }
    case 'tone-apply': {
      const profiles = (cfg.toneProfiles as ToneProfile[]) ?? [];
      const profile = profiles.find((p) => p.id === str(body, 'profileId'));
      if (!profile) throw new Error(`unknown tone profile ${str(body, 'profileId')}`);
      const result = applyToneProfile(profile, str(body, 'draft'));
      const record = await store.saveRecord({ item: 'AI-13.05', kind: 'tone-draft', title: profile.name,
        payload: { ...result }, status: 'pending' });
      return { ...result, record };
    }
    case 'backup-run': {
      const exported = await store.settings('ai48.foundation');
      const snapshot = JSON.stringify(exported);
      const record = await store.saveRecord({ item: 'SEC-06', kind: 'backup', title: 'AI settings/audit backup',
        payload: { plan: aiBackupPlan(cfg), sha256: createHash('sha256').update(snapshot).digest('hex'),
          bytes: Buffer.byteLength(snapshot), reason: str(body, 'reason'), encryption: cfg.backupEncryption },
        status: 'done' });
      return { record, plan: aiBackupPlan(cfg) };
    }
    case 'backup-due': {
      const runs = await store.listRecords('SEC-06', 'backup', 'done', 1);
      const last = runs[0]?.created_at ?? null;
      return { due: backupDue(last, new Date().toISOString()), lastBackupAt: last };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
