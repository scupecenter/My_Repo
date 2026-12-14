import {
  conditionsMet, dispatchAction, opsProgress, promoteMode, runAutomation as runAutomationEngine,
  stopAutomation, stopOpsPlan, validateAutomation,
} from './automation';
import type { AutomationDefinition, OpsPlan, RunLog, RunMode } from './automation';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const AUTOMATION_OPS: Ai48Op[] = [
  { op: 'define', item: 'AI-05.01', write: true, fields: [f('name', 'Name', 'الاسم'), f('triggerKind', 'Trigger', 'المشغل', 'select', ['event', 'schedule', 'threshold', 'absence']), f('triggerValue', 'Event / cron / metric', 'الحدث / الجدولة / المقياس'), f('tool', 'Registered tool', 'الأداة المسجلة', 'select', ['ai48.notify', 'ai48.record.save', 'ai48.record.transition']), f('project', 'Project code', 'رمز المشروع')] },
  { op: 'promote-mode', item: 'AI-05.02', write: true, fields: [f('recordId', 'Automation record id', 'معرف الأوتوميشن'), f('mode', 'Mode', 'الوضع', 'select', ['simulate', 'approve-each', 'automatic-bounded']), f('approvalRecordId', 'Approval record id', 'معرف سجل الاعتماد')] },
  { op: 'run', item: 'AI-05.05', write: true, fields: [f('recordId', 'Automation record id', 'معرف الأوتوميشن'), f('eventKey', 'Event field', 'حقل الحدث'), f('eventValue', 'Event value', 'قيمة الحدث'), f('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار')] },
  { op: 'stop', item: 'AI-05.05', write: true, fields: [f('recordId', 'Automation record id', 'معرف الأوتوميشن'), f('reason', 'Reason', 'السبب')] },
  { op: 'runs', item: 'AI-05.05', write: false, fields: [] },
  { op: 'ops-plan', item: 'SURF-02', write: true, fields: [f('goal', 'Goal', 'الهدف', 'textarea'), f('tasks', 'Tasks (title|due ISO per line)', 'المهام (عنوان|موعد لكل سطر)', 'textarea')] },
  { op: 'ops-progress', item: 'AI-05.09', write: true, fields: [f('recordId', 'Plan record id', 'معرف الخطة')] },
  { op: 'ops-stop', item: 'AI-05.11', write: true, fields: [f('recordId', 'Plan record id', 'معرف الخطة'), f('reason', 'Reason', 'السبب')] },
  { op: 'dispatch-action', item: 'INT-05', write: true, fields: [f('origin', 'Origin', 'المنشأ', 'select', ['ask', 'automation', 'ops-manager']), f('tool', 'Tool', 'الأداة'), f('approvalRecordId', 'Approval record id', 'معرف سجل الاعتماد')] },
  { op: 'tick', item: 'SYS-09', write: true, fields: [] },
];
export const REGISTERED_TOOLS = ['ai48.notify', 'ai48.record.save', 'ai48.record.transition', 'ai48.settings.read', 'ai48.sites.aggregate'];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const optStr = (b: Body, k: string): string | undefined => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);

export async function runAutomation(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = AUTOMATION_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const maxActions = Number(settings.maxActionsPerRun ?? 20);
  switch (op) {
    case 'define': {
      const kind = str(body, 'triggerKind');
      const trigger = kind === 'schedule' ? { kind, cron: str(body, 'triggerValue') }
        : kind === 'threshold' ? { kind, metric: str(body, 'triggerValue'), operator: '>' as const, value: 0 }
        : kind === 'absence' ? { kind, event: str(body, 'triggerValue'), withinHours: 24 }
        : { kind: 'event' as const, event: str(body, 'triggerValue') };
      const def: AutomationDefinition = { id: '', tenantId: 'default', name: str(body, 'name'), trigger: trigger as never,
        conditions: [], actions: [{ tool: str(body, 'tool'), params: {} }],
        scope: { projectIds: optStr(body, 'project') ? [optStr(body, 'project')!] : [] },
        ownerId: ctx.scope.user_id, version: 1, mode: (settings.defaultMode as RunMode) ?? 'simulate',
        enabled: true, bounds: { maxActionsPerRun: maxActions, maxRunsPerDay: 50 } };
      const errors = validateAutomation(def, REGISTERED_TOOLS);
      if (errors.length) throw new Error(errors.join('; '));
      const record = await store.saveRecord({ item: 'AI-05.01', kind: 'automation', title: def.name,
        payload: { definition: def }, project: optStr(body, 'project') ?? null, status: 'active' });
      def.id = record.id;
      const saved = await store.saveRecord({ item: 'AI-05.01', kind: 'automation', id: record.id, title: def.name, payload: { definition: def }, status: 'active' });
      return { definition: def, record: saved, surface: 'SURF-01 list/search/create/edit/simulate/versions/runs/DLQ' };
    }
    case 'promote-mode': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const def = rec.payload.definition as AutomationDefinition;
      let approval: { by: string; at: string; note: string } | undefined;
      if (optStr(body, 'approvalRecordId')) {
        const a = await store.getRecord(optStr(body, 'approvalRecordId')!);
        if (a.status !== 'approved') throw new Error('approval record is not approved');
        approval = { by: a.owner_id, at: a.updated_at, note: a.title };
      }
      const next = promoteMode(def, str(body, 'mode') as RunMode, approval);
      const record = await store.saveRecord({ item: 'AI-05.02', kind: 'automation', id: rec.id, title: rec.title,
        payload: { definition: next, approval: approval ?? null }, status: rec.status });
      return { definition: next, record };
    }
    case 'run': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const def = rec.payload.definition as AutomationDefinition;
      const prior = (await store.listRecords('AI-05.05', 'automation-run', null, 200))
        .map((r) => r.payload.run as RunLog).filter(Boolean);
      const event: Record<string, unknown> = {};
      if (optStr(body, 'eventKey')) event[optStr(body, 'eventKey')!] = optStr(body, 'eventValue') ?? '';
      const run = runAutomationEngine(def, event, str(body, 'idempotencyKey'), prior, new Date().toISOString());
      const executed: string[] = [];
      if (run.status === 'executed') {
        for (const action of run.executedActions) {
          if (action.tool === 'ai48.notify') {
            await store.notify(rec.id, ctx.scope.user_id, `Automation ${def.name} ran`, 'Automatic bounded run', '/ai/design48/automation');
            executed.push(action.tool);
          }
        }
      }
      const record = await store.saveRecord({ item: 'AI-05.05', kind: 'automation-run', title: `${def.name} run`,
        payload: { run, event, conditionsMet: conditionsMet(def, event), executedTools: executed },
        status: run.status === 'awaiting-approval' ? 'awaiting-approval' : run.status === 'failed' ? 'dead' : 'done',
        idempotencyKey: str(body, 'idempotencyKey'),
        links: [{ type: 'automation', id: rec.id }] });
      return { run, record };
    }
    case 'stop': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const def = stopAutomation(rec.payload.definition as AutomationDefinition);
      await store.saveRecord({ item: 'AI-05.05', kind: 'automation', id: rec.id, title: rec.title, payload: { definition: def }, status: 'stopped' });
      return { definition: def, reason: str(body, 'reason') };
    }
    case 'runs': return { items: await store.listRecords('AI-05.05', 'automation-run') };
    case 'ops-plan': {
      const tasks = str(body, 'tasks').split('\n').filter(Boolean).map((line, i) => {
        const [title, dueAt] = line.split('|').map((x) => x.trim());
        return { id: `t${i + 1}`, title: title ?? line, ownerId: ctx.scope.user_id, dueAt: dueAt ?? new Date().toISOString(), state: 'pending' as const };
      });
      const plan: OpsPlan = { id: '', goal: str(body, 'goal'), tasks, state: 'active' };
      const record = await store.saveRecord({ item: 'SURF-02', kind: 'ops-plan', title: plan.goal, payload: { plan }, status: 'active' });
      plan.id = record.id;
      return { plan, record };
    }
    case 'ops-progress': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const plan = rec.payload.plan as OpsPlan;
      const progress = opsProgress(plan, new Date().toISOString());
      const record = await store.saveRecord({ item: 'AI-05.09', kind: 'ops-progress', title: plan.goal,
        payload: { progress, citations: plan.tasks.map((t) => ({ task: t.id, state: t.state, dueAt: t.dueAt })) },
        status: progress.needsReplan ? 'pending' : 'done', links: [{ type: 'ops-plan', id: rec.id }] });
      if (progress.needsReplan) await store.notify(rec.id, ctx.scope.user_id, 'Plan needs replan', plan.goal, '/ai/design48/automation');
      return { progress, record };
    }
    case 'ops-stop': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const { plan, report } = stopOpsPlan(rec.payload.plan as OpsPlan);
      const record = await store.transition(rec.id, 'stopped', str(body, 'reason'), { plan, report, needsRollback: report.notDone });
      return { plan, report, record };
    }
    case 'dispatch-action': {
      let approved = false;
      if (optStr(body, 'approvalRecordId')) {
        const a = await store.getRecord(optStr(body, 'approvalRecordId')!);
        approved = a.status === 'approved';
      }
      const tool = str(body, 'tool');
      if (!REGISTERED_TOOLS.includes(tool)) throw new Error(`unregistered tool ${tool}`);
      const result = dispatchAction(str(body, 'origin') as never, { tool, params: {} }, { approved, writeTool: tool !== 'ai48.settings.read' });
      const record = await store.saveRecord({ item: 'INT-05', kind: 'action-dispatch', title: tool,
        payload: { origin: str(body, 'origin'), tool, approved, ...result }, status: result.allowed ? 'done' : 'pending' });
      return { ...result, record };
    }
    case 'tick': return store.tick();
    default: throw new Error(`unknown operation ${op}`);
  }
}
