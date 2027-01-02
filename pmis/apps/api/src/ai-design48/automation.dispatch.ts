import {
  conditionsMet, dispatchAction, opsProgress, promoteMode, runAutomation as runAutomationEngine,
  stopAutomation, stopOpsPlan, validateAutomation,
} from './automation';
import type { AutomationDefinition, OpsPlan, RunLog, RunMode } from './automation';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';
import { AUTOMATION_SURFACE, OPERATIONS_SURFACE, modeTransition, planRun, progressReport, serviceMayRun, stopOperationsTask, surfaceVisible, validateAutomationDef, validateRunLog, type AutomationDef, type RunMode as OpsRunMode } from '../automation-ops/ai-automation-ops.rules';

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
  { op: 'guard-run', item: 'AI-05.03', write: true, fields: [f('recordId', 'Automation record id', 'معرف الأوتوميشن'), f('idempotencyKey', 'Idempotency key', 'مفتاح عدم التكرار'), f('attempt', 'Attempt number', 'رقم المحاولة', 'number'), f('elapsedSeconds', 'Elapsed seconds', 'الثواني المنقضية', 'number')] },
  { op: 'approval-gate', item: 'AI-05.04', write: true, fields: [f('actionKind', 'Action kind', 'نوع الفعل', 'select', ['external-send', 'data-edit', 'commitment', 'internal-draft']), f('mode', 'Automation mode', 'وضع الأوتوميشن', 'select', ['simulate', 'approve-each', 'automatic-bounded']), f('exceptionRecordId', 'Narrow exception record id (optional)', 'معرف الاستثناء الضيق (اختياري)'), f('approvalRecordId', 'Approval record id (optional)', 'معرف سجل الاعتماد (اختياري)')] },
  { op: 'loop-check', item: 'AI-05.06', write: true, fields: [f('edges', 'Edges automation->automation (one per line)', 'الحواف أوتوميشن->أوتوميشن (سطر لكل حافة)', 'textarea'), f('writes', 'Record writes automation:record (one per line)', 'كتابات السجلات أوتوميشن:سجل (سطر لكل كتابة)', 'textarea')] },
  { op: 'goal-plan', item: 'AI-05.07', write: true, fields: [f('goal', 'Goal in natural language', 'الهدف بلغة طبيعية', 'textarea'), f('project', 'Project code', 'رمز المشروع'), f('knownInputs', 'Known inputs (one per line)', 'المدخلات المعروفة (سطر لكل مدخل)', 'textarea')] },
  { op: 'ops-mode', item: 'AI-05.08', write: true, fields: [f('mode', 'Mode', 'الوضع', 'select', ['consult-only', 'draft-with-approval', 'low-impact-execute']), f('steps', 'Steps title|impact per line', 'الخطوات عنوان|أثر لكل سطر', 'textarea')] },
  { op: 'limits-check', item: 'AI-05.10', write: true, fields: [f('actionKind', 'Action kind', 'نوع الفعل', 'select', ['sign', 'pay', 'external-send', 'delete', 'data-edit', 'internal-draft', 'notify']), f('viaGovernedWrite', 'Via AI-03.16 governed write', 'عبر كتابة AI-03.16 المحوكمة', 'boolean'), f('requiredGrant', 'Required grant module.action', 'الصلاحية المطلوبة وحدة.فعل')] },
  { op: 'observability', item: 'PLATREV-28', write: true, fields: [f('instanceId', 'Workflow/automation instance record id', 'معرف نسخة التدفق/الأوتوميشن'), f('replay', 'Request safe replay', 'طلب إعادة آمنة', 'boolean')] },
  { op: 'scheduler-registry', item: 'APPROVED-05', write: true, fields: [f('jobKey', 'Job key', 'مفتاح المهمة'), f('schedule', 'Schedule (cron)', 'الجدولة'), f('source', 'Source registry', 'سجل المصدر', 'select', ['job_registry', 'pmo_ticks'])] },
  { op: 'settings-changed', item: 'APPROVED-06', write: true, fields: [f('settingKey', 'Setting key', 'مفتاح الإعداد'), f('changeId', 'Change event id', 'معرف حدث التغيير'), f('summary', 'Change summary', 'ملخص التغيير')] },
  { op: 'tick', item: 'SYS-09', write: true, fields: [] },
];
const REGISTERED_TOOLS = ['ai48.notify', 'ai48.record.save', 'ai48.record.transition', 'ai48.settings.read', 'ai48.sites.aggregate'];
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
      // The AI-05.01 definition contract judged on the same definition:
      // registered tools only, named owner/scope/trigger, positive limits.
      const slug = def.name.toLowerCase().replace(/[^a-z0-9_.]+/g, '_').replace(/^_+|_+$/g, '');
      const rulesDef: AutomationDef = {
        key: /^[a-z]/.test(slug) ? slug : `a_${slug || 'automation'}`,
        version: def.version, owner: def.ownerId,
        scope: def.scope.projectIds.length ? def.scope.projectIds.join(',') : 'tenant',
        trigger: { kind: def.trigger.kind, detail: str(body, 'triggerValue') },
        conditions: def.conditions.map((c) => c.field),
        tool_keys: def.actions.map((a) => a.tool),
        mode: def.mode === 'simulate' ? 'dry_run'
          : def.mode === 'approve-each' ? 'approval_each_time' : 'automatic_within_limits',
        limits: { max_actions_per_day: def.bounds.maxRunsPerDay * def.bounds.maxActionsPerRun,
          max_records_per_run: def.bounds.maxActionsPerRun },
        enabled: def.enabled,
      };
      errors.push(...validateAutomationDef(rulesDef, REGISTERED_TOOLS));
      if (errors.length) throw new Error(errors.join('; '));
      const record = await store.saveRecord({ item: 'AI-05.01', kind: 'automation', title: def.name,
        payload: { definition: def }, project: optStr(body, 'project') ?? null, status: 'active' });
      def.id = record.id;
      const saved = await store.saveRecord({ item: 'AI-05.01', kind: 'automation', id: record.id, title: def.name, payload: { definition: def }, status: 'active' });
      return { definition: def, record: saved, surface: 'SURF-01 list/search/create/edit/simulate/versions/runs/DLQ',
        automation_surface: { ...AUTOMATION_SURFACE,
          visible: surfaceVisible(AUTOMATION_SURFACE, settings.enabled !== false, ctx.grants) },
        operations_surface: { ...OPERATIONS_SURFACE,
          visible: surfaceVisible(OPERATIONS_SURFACE, settings.enabled !== false, ctx.grants) },
        service_may_run: serviceMayRun({ automation_engine: settings.enabled !== false }, 'automation_engine'),
        plan_run: planRun(rulesDef, false) };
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
      const opsMode = (m: string): OpsRunMode => m === 'simulate' ? 'dry_run'
        : m === 'approve-each' ? 'approval_each_time' : 'automatic_within_limits';
      const transition = modeTransition(opsMode(def.mode), opsMode(str(body, 'mode')),
        approval ? { approved_by: approval.by, note: approval.note } : undefined);
      if (!transition.ok) throw new Error(transition.reason);
      const next = promoteMode(def, str(body, 'mode') as RunMode, approval);
      const record = await store.saveRecord({ item: 'AI-05.02', kind: 'automation', id: rec.id, title: rec.title,
        payload: { definition: next, approval: approval ?? null }, status: rec.status });
      return { definition: next, record, mode_transition: transition };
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
      // AI-05.05 run-log contract over the run that just happened: every
      // planned action must carry a result or an error; a parked or
      // stopped run reports that gap instead of looking complete.
      const runLogProblems = validateRunLog({
        automation_key: def.id || def.name, started_at: run.startedAt,
        trigger_detail: JSON.stringify(event), read_record_ids: [],
        decision: run.status,
        actions: run.plannedActions.map((a) => a.tool),
        results: executed,
        errors: run.error ? [run.error] : [],
        idempotency_key: run.idempotencyKey,
      });
      const record = await store.saveRecord({ item: 'AI-05.05', kind: 'automation-run', title: `${def.name} run`,
        payload: { run, event, conditionsMet: conditionsMet(def, event), executedTools: executed, runLogProblems },
        status: run.status === 'awaiting-approval' ? 'awaiting-approval' : run.status === 'failed' ? 'dead' : 'done',
        idempotencyKey: str(body, 'idempotencyKey'),
        links: [{ type: 'automation', id: rec.id }] });
      return { run, record, run_log_problems: runLogProblems };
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
      const nowIso = new Date().toISOString();
      const progress = opsProgress(plan, nowIso);
      // AI-05.09 progress-vs-plan report over the same stored plan tasks.
      const report = progressReport(plan.tasks.map((t, i) => ({
        key: t.id, title: t.title, owner: t.ownerId, due: t.dueAt,
        depends_on: i === 0 ? [] : [plan.tasks[i - 1]!.id],
        state: t.state, evidence_ids: [] })), nowIso);
      const record = await store.saveRecord({ item: 'AI-05.09', kind: 'ops-progress', title: plan.goal,
        payload: { progress, report, citations: plan.tasks.map((t) => ({ task: t.id, state: t.state, dueAt: t.dueAt })) },
        status: progress.needsReplan ? 'pending' : 'done', links: [{ type: 'ops-plan', id: rec.id }] });
      if (progress.needsReplan) await store.notify(rec.id, ctx.scope.user_id, 'Plan needs replan', plan.goal, '/ai/design48/automation');
      return { progress, progress_report: report, record };
    }
    case 'ops-stop': {
      const rec = await store.getRecord(str(body, 'recordId'));
      const { plan, report } = stopOpsPlan(rec.payload.plan as OpsPlan);
      const record = await store.transition(rec.id, 'stopped', str(body, 'reason'), { plan, report, needsRollback: report.notDone });
      return { plan, report, record,
        stop_operations_task: stopOperationsTask(plan.tasks.map((t, i) => ({
          key: t.id, title: t.title, owner: t.ownerId, due: t.dueAt,
          depends_on: i === 0 ? [] : [plan.tasks[i - 1]!.id],
          state: t.state === 'done' ? 'done' as const : 'pending' as const,
          evidence_ids: [] }))) };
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

    case 'guard-run': {
      // AI-05.03: idempotency, hourly/daily rate caps, bounded retry to DLQ
      // with owner alert, per-run timeout. Duplicate key never re-executes.
      const key = str(body, 'idempotencyKey');
      const attempt = Math.max(1, Number(body.attempt ?? 1));
      const elapsed = Math.max(0, Number(body.elapsedSeconds ?? 0));
      const prior = await store.listRecords('AI-05.03', 'guarded-run', null, 200);
      const duplicate = prior.some((r) => (r.payload as Record<string, unknown>).idempotencyKey === key && r.status === 'done');
      const now = Date.now();
      const inWindow = (ms: number) => prior.filter((r) => now - Date.parse(r.created_at) < ms).length;
      const hourCap = Number(settings.maxRunsPerHour ?? 60);
      const dayCap = Number(settings.maxRunsPerDay ?? 500);
      const maxAttempts = Number(settings.dlqAfterAttempts ?? 5);
      const timeoutSeconds = Number(settings.runTimeoutSeconds ?? 300);
      let decision = 'execute'; let reason = 'inside idempotency, rate and timeout bounds';
      if (duplicate) { decision = 'duplicate_noop'; reason = 'idempotency key already executed; second execution refused'; }
      else if (elapsed > timeoutSeconds) { decision = attempt >= maxAttempts ? 'dlq' : 'retry'; reason = `run timeout ${timeoutSeconds}s exceeded`; }
      else if (inWindow(3600_000) >= hourCap || inWindow(86400_000) >= dayCap) { decision = 'rate_limited'; reason = `rate cap reached (hour ${hourCap}, day ${dayCap})`; }
      else if (attempt > maxAttempts) { decision = 'dlq'; reason = `attempt ${attempt} beyond bounded retry ${maxAttempts}`; }
      const record = await store.saveRecord({ item: 'AI-05.03', kind: 'guarded-run', title: `guard ${key}`,
        payload: { idempotencyKey: key, attempt, elapsedSeconds: elapsed, decision, reason, hourCap, dayCap, maxAttempts, timeoutSeconds },
        status: decision === 'execute' ? 'done' : decision === 'dlq' ? 'dead' : 'pending',
        idempotencyKey: decision === 'execute' ? key : null,
        links: optStr(body, 'recordId') ? [{ type: 'automation', id: optStr(body, 'recordId')! }] : [] });
      if (decision === 'dlq') await store.notify(record.id, ctx.scope.user_id, 'Automation run dead-lettered', reason, '/ai/design48/automation');
      return { decision, reason, executed: decision === 'execute', record };
    }
    case 'approval-gate': {
      // AI-05.04: high-impact actions gate in every mode; only a narrow,
      // approved, audited, unexpired exception record can waive the gate.
      const kind = str(body, 'actionKind');
      const high = ['external-send', 'data-edit', 'commitment'].includes(kind);
      let exceptionOk = false; let exceptionNote = 'no exception record';
      if (optStr(body, 'exceptionRecordId')) {
        const e = await store.getRecord(optStr(body, 'exceptionRecordId')!);
        const p = e.payload as Record<string, unknown>;
        exceptionOk = e.status === 'approved' && p.scope === kind && typeof p.expiresAt === 'string'
          && Date.parse(p.expiresAt as string) > Date.now() && p.audited === true;
        exceptionNote = exceptionOk ? 'narrow approved audited unexpired exception applies'
          : 'exception rejected: must be approved, scoped to this action kind, audited and unexpired';
      }
      let approved = false;
      if (optStr(body, 'approvalRecordId')) {
        const a = await store.getRecord(optStr(body, 'approvalRecordId')!);
        approved = a.status === 'approved';
      }
      const gated = high && !exceptionOk;
      const decision = !gated ? 'proceed' : approved ? 'proceed_approved' : 'awaiting_approval';
      const record = await store.saveRecord({ item: 'AI-05.04', kind: 'approval-gate', title: `${kind} gate`,
        payload: { actionKind: kind, mode: str(body, 'mode'), high, gated, exceptionOk, exceptionNote, approved, decision },
        status: decision === 'awaiting_approval' ? 'awaiting-approval' : 'done' });
      if (decision === 'awaiting_approval') await store.notify(record.id, ctx.scope.user_id, 'High-impact automation action needs approval', kind, '/ai/design48/automation');
      return { decision, gated, executed: decision !== 'awaiting_approval', exceptionNote, record };
    }
    case 'loop-check': {
      // AI-05.06: simulation-time cycle + same-record conflict detection;
      // co-activation is refused until the loop/conflict is resolved.
      const edges = str(body, 'edges').split('\n').filter(Boolean).map((l) => l.split('->').map((x) => x.trim()));
      const graph = new Map<string, string[]>();
      for (const [a, b] of edges) if (a && b) graph.set(a, [...(graph.get(a) ?? []), b]);
      const cycles: string[][] = []; const state = new Map<string, number>(); const stack: string[] = [];
      const visit = (n: string): void => {
        state.set(n, 1); stack.push(n);
        for (const m of graph.get(n) ?? []) {
          if (state.get(m) === 1) cycles.push([...stack.slice(stack.indexOf(m)), m]);
          else if (!state.get(m)) visit(m);
        }
        stack.pop(); state.set(n, 2);
      };
      for (const n of graph.keys()) if (!state.get(n)) visit(n);
      const writes = new Map<string, string[]>();
      for (const l of str(body, 'writes').split('\n').filter(Boolean)) {
        const [auto, rec] = l.split(':').map((x) => x.trim());
        if (auto && rec) writes.set(rec, [...(writes.get(rec) ?? []), auto]);
      }
      const conflicts = [...writes.entries()].filter(([, a]) => new Set(a).size > 1)
        .map(([record, automations]) => ({ record, automations: [...new Set(automations)] }));
      const blocked = cycles.length > 0 || conflicts.length > 0;
      const record = await store.saveRecord({ item: 'AI-05.06', kind: 'activation-decision',
        title: blocked ? 'co-activation refused' : 'co-activation allowed',
        payload: { cycles, conflicts, blocked }, status: blocked ? 'pending' : 'done' });
      return { blocked, cycles, conflicts, decision: blocked ? 'refuse_co_activation' : 'allow_co_activation', record };
    }
    case 'goal-plan': {
      // AI-05.07: natural-language goal -> reviewable plan only, never
      // immediate execution: tasks, dependencies, proposed owners, due
      // offsets, missing inputs, risks and approval points.
      const goal = str(body, 'goal');
      const known = (optStr(body, 'knownInputs') ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
      const required = ['project', 'period', 'owner', 'source-data'];
      if (optStr(body, 'project')) known.push('project');
      const missingInputs = required.filter((r) => !known.includes(r));
      const steps: Array<[string, string, number, string]> = [
        ['collect', 'Collect source data and evidence', 1, 'project-owner'],
        ['validate', 'Validate completeness and QC', 2, 'quality-reviewer'],
        ['draft', 'Draft outputs for review', 3, 'ops-manager'],
        ['approve', 'Approval point before any commitment', 4, 'approver'],
        ['close', 'Close with cited summary', 5, 'project-owner'],
      ];
      const tasks = steps.map(([id, title, dueOffsetDays, proposedOwner], i) => ({
        id, title, proposedOwner, dueOffsetDays,
        dependsOn: i === 0 ? [] : [steps[i - 1]![0]],
        approvalPoint: id === 'approve',
      }));
      const plan = { goal, project: optStr(body, 'project') ?? null, tasks, missingInputs,
        risks: missingInputs.map((m) => `missing input: ${m}`),
        approvalPoints: tasks.filter((x) => x.approvalPoint).map((x) => x.id),
        executesImmediately: false };
      const record = await store.saveRecord({ item: 'AI-05.07', kind: 'goal-plan', title: goal,
        payload: { plan }, project: optStr(body, 'project') ?? null, status: 'pending' });
      return { plan, record };
    }
    case 'ops-mode': {
      // AI-05.08: consult-only never executes; draft-with-approval drafts;
      // low-impact executes inside bounds and stops at any high step.
      const mode = str(body, 'mode');
      const steps = str(body, 'steps').split('\n').filter(Boolean).map((l) => {
        const [title, impact] = l.split('|').map((x) => x.trim());
        return { title: title ?? l, impact: impact === 'high' ? 'high' : 'low' };
      });
      const decided = steps.map((s) => ({
        ...s,
        action: mode === 'consult-only' ? 'advise_only'
          : mode === 'draft-with-approval' ? 'draft_for_approval'
          : s.impact === 'high' ? 'stop_for_approval' : 'execute_low_impact',
      }));
      const stoppedAt = decided.findIndex((s) => s.action === 'stop_for_approval');
      const record = await store.saveRecord({ item: 'AI-05.08', kind: 'ops-mode-run', title: mode,
        payload: { mode, steps: decided, stoppedAt: stoppedAt < 0 ? null : stoppedAt },
        status: stoppedAt < 0 ? 'done' : 'awaiting-approval' });
      return { mode, steps: decided, stoppedAt: stoppedAt < 0 ? null : stoppedAt, record };
    }
    case 'limits-check': {
      // AI-05.10: explicit limits. Never sign, pay, send externally or
      // delete; data edits only via the AI-03.16 governed write; the
      // requester's own grants only, never wider.
      const kind = str(body, 'actionKind');
      const forbidden = ['sign', 'pay', 'external-send', 'delete'];
      const grant = optStr(body, 'requiredGrant') ?? 'ai.edit';
      const hasGrant = ctx.scope.is_admin || ctx.grants.includes(grant);
      let decision = 'allowed'; let reason = 'inside explicit limits and requester grants';
      if (forbidden.includes(kind)) { decision = 'denied'; reason = `${kind} is outside automation limits in every mode`; }
      else if (kind === 'data-edit' && body.viaGovernedWrite !== true) { decision = 'denied'; reason = 'data edits only via the AI-03.16 governed write path'; }
      else if (!hasGrant) { decision = 'denied'; reason = `requester lacks ${grant}; automation never widens permissions`; }
      const record = await store.saveRecord({ item: 'AI-05.10', kind: 'limits-decision', title: `${kind} ${decision}`,
        payload: { actionKind: kind, decision, reason, requiredGrant: grant, hasGrant },
        status: decision === 'allowed' ? 'done' : 'pending' });
      return { decision, reason, record };
    }
    case 'observability': {
      // PLATREV-28: instance trace, stuck detection against SLA, safe
      // replay (idempotent key + approval), never a blind re-run.
      const inst = await store.getRecord(str(body, 'instanceId'));
      const slaMinutes = Number(settings.stuckSlaMinutes ?? 120);
      const ageMinutes = Math.max(0, Math.round((Date.now() - Date.parse(inst.updated_at)) / 60000));
      const stuck = ['open', 'pending', 'active', 'awaiting-approval'].includes(inst.status) && ageMinutes > slaMinutes;
      const trace = { instanceId: inst.id, item: inst.item_code, kind: inst.kind, status: inst.status,
        version: inst.version, ageMinutes, slaMinutes, stuck, links: inst.links };
      let replay: Record<string, unknown> | null = null;
      if (body.replay === true) {
        replay = { requested: true, safe: true, idempotencyKey: `replay:${inst.id}:v${inst.version}`,
          requiresApproval: true, note: 'replay reuses the idempotency key and waits for approval; no blind re-run' };
      }
      const record = await store.saveRecord({ item: 'PLATREV-28', kind: 'observability-trace',
        title: `trace ${inst.id}`, payload: { trace, replay },
        status: stuck ? 'pending' : 'done', links: [{ type: 'instance', id: inst.id }] });
      if (stuck) await store.notify(record.id, ctx.scope.user_id, 'Workflow instance stuck beyond SLA', `${inst.kind} ${ageMinutes}m > ${slaMinutes}m`, '/ai/design48/automation');
      return { trace, replay, record };
    }
    case 'scheduler-registry': {
      // APPROVED-05: one unified job_registry plus approvals inbox; the
      // duplicate pmo_ticks registry is refused, never written twice.
      const source = str(body, 'source');
      const inbox = await store.listRecords('AI-05.04', 'approval-gate', 'awaiting-approval', 50);
      if (source === 'pmo_ticks') {
        const record = await store.saveRecord({ item: 'APPROVED-05', kind: 'scheduler-decision',
          title: `duplicate registry refused ${str(body, 'jobKey')}`,
          payload: { jobKey: str(body, 'jobKey'), source, decision: 'refused_duplicate_registry' }, status: 'pending' });
        return { decision: 'refused_duplicate_registry', approvalsInbox: inbox.length, record };
      }
      const record = await store.saveRecord({ item: 'APPROVED-05', kind: 'job-registry',
        title: str(body, 'jobKey'),
        payload: { jobKey: str(body, 'jobKey'), schedule: str(body, 'schedule'), registry: 'job_registry' },
        status: 'active', idempotencyKey: `job:${str(body, 'jobKey')}` });
      return { decision: 'registered', registry: 'job_registry', approvalsInbox: inbox.length, record };
    }
    case 'settings-changed': {
      // APPROVED-06: settings_changed event flows into automation once per
      // change id (dedupe), linked and notified, no silent side effect.
      const changeId = str(body, 'changeId');
      const prior = await store.listRecords('APPROVED-06', 'settings-changed', null, 200);
      const duplicate = prior.some((r) => (r.payload as Record<string, unknown>).changeId === changeId);
      const record = await store.saveRecord({ item: 'APPROVED-06', kind: 'settings-changed',
        title: str(body, 'settingKey'),
        payload: { settingKey: str(body, 'settingKey'), changeId, summary: str(body, 'summary'), duplicate },
        status: duplicate ? 'done' : 'pending', idempotencyKey: `settings:${changeId}` });
      if (!duplicate) await store.notify(record.id, ctx.scope.user_id, 'Settings changed: automation review', str(body, 'summary'), '/ai/design48/automation');
      return { decision: duplicate ? 'duplicate_noop' : 'queued_for_automation', record };
    }
    case 'tick': return store.tick();
    default: throw new Error(`unknown operation ${op}`);
  }
}
