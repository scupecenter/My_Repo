import { describe, expect, it } from 'vitest';
import { runAutomation } from '../src/ai-design48/automation.dispatch';

/** Acceptance: AI-05.03/04/06/07/08/10 + PLATREV-28 + APPROVED-05/06 decisions. */
function fakeStore(seed: Array<Record<string, unknown>> = []) {
  const records = [...seed];
  let n = 0;
  return {
    records,
    require: () => undefined,
    listRecords: async (item: string, kind?: string | null, status?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind) && (!status || r.status === status)),
    getRecord: async (id: string) => {
      const r = records.find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    saveRecord: async (input: Record<string, unknown>) => {
      const r = { id: `rec-${++n}`, item_code: input.item, kind: input.kind, status: input.status ?? 'open',
        title: input.title ?? '', payload: input.payload ?? {}, links: input.links ?? [],
        owner_id: 'user-1', version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      records.push(r);
      return r;
    },
    notify: async () => ({}),
    tick: async () => ({}),
  };
}
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false }, grants: ['ai.edit', 'ai.view'] } as never;
const settings = { maxRunsPerHour: 60, maxRunsPerDay: 500, dlqAfterAttempts: 5, runTimeoutSeconds: 300, stuckSlaMinutes: 120 };

describe('automation guardrails slice', () => {
  it('AI-05.03 duplicate idempotency key never re-executes; timeout retries then DLQs', async () => {
    const store = fakeStore([{ id: 'r1', item_code: 'AI-05.03', kind: 'guarded-run', status: 'done',
      payload: { idempotencyKey: 'k1' }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), links: [], version: 1 }]);
    const dup = await runAutomation(store as never, ctx, 'guard-run', { recordId: 'a1', idempotencyKey: 'k1', attempt: 1, elapsedSeconds: 1 }, settings) as { decision: string; executed: boolean };
    expect(dup.decision).toBe('duplicate_noop');
    expect(dup.executed).toBe(false);
    const dlq = await runAutomation(store as never, ctx, 'guard-run', { recordId: 'a1', idempotencyKey: 'k2', attempt: 5, elapsedSeconds: 999 }, settings) as { decision: string };
    expect(dlq.decision).toBe('dlq');
  });
  it('AI-05.04 high-impact gates in automatic mode; narrow exception waives', async () => {
    const store = fakeStore([{ id: 'ex1', item_code: 'AI-05.04', kind: 'exception', status: 'approved',
      payload: { scope: 'external-send', audited: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() },
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(), links: [], version: 1 }]);
    const gated = await runAutomation(store as never, ctx, 'approval-gate', { actionKind: 'external-send', mode: 'automatic-bounded' }, settings) as { decision: string };
    expect(gated.decision).toBe('awaiting_approval');
    const waived = await runAutomation(store as never, ctx, 'approval-gate', { actionKind: 'external-send', mode: 'automatic-bounded', exceptionRecordId: 'ex1' }, settings) as { decision: string };
    expect(waived.decision).toBe('proceed');
  });
  it('AI-05.06 cycle and same-record conflict block co-activation', async () => {
    const store = fakeStore();
    const r = await runAutomation(store as never, ctx, 'loop-check', { edges: 'a->b\nb->a', writes: 'a:rec1\nb:rec1' }, settings) as { blocked: boolean; cycles: unknown[]; conflicts: unknown[] };
    expect(r.blocked).toBe(true);
    expect(r.cycles.length).toBeGreaterThan(0);
    expect(r.conflicts.length).toBe(1);
  });
  it('AI-05.07 goal plan is review-only with missing inputs and approval point', async () => {
    const store = fakeStore();
    const r = await runAutomation(store as never, ctx, 'goal-plan', { goal: 'Prepare month close', project: 'PMIS', knownInputs: 'period' }, settings) as { plan: { executesImmediately: boolean; missingInputs: string[]; approvalPoints: string[] } };
    expect(r.plan.executesImmediately).toBe(false);
    expect(r.plan.missingInputs).toContain('owner');
    expect(r.plan.approvalPoints).toContain('approve');
  });
  it('AI-05.08 low-impact mode stops at high step; consult never executes', async () => {
    const store = fakeStore();
    const r = await runAutomation(store as never, ctx, 'ops-mode', { mode: 'low-impact-execute', steps: 'draft|low\nsend|high' }, settings) as { stoppedAt: number; steps: Array<{ action: string }> };
    expect(r.stoppedAt).toBe(1);
    expect(r.steps[0]!.action).toBe('execute_low_impact');
    const c = await runAutomation(store as never, ctx, 'ops-mode', { mode: 'consult-only', steps: 'draft|low' }, settings) as { steps: Array<{ action: string }> };
    expect(c.steps[0]!.action).toBe('advise_only');
  });
  it('AI-05.10 sign/pay/external/delete denied; data edit needs governed write and grant', async () => {
    const store = fakeStore();
    for (const actionKind of ['sign', 'pay', 'external-send', 'delete']) {
      const r = await runAutomation(store as never, ctx, 'limits-check', { actionKind, viaGovernedWrite: true, requiredGrant: 'ai.edit' }, settings) as { decision: string };
      expect(r.decision).toBe('denied');
    }
    const bare = await runAutomation(store as never, ctx, 'limits-check', { actionKind: 'data-edit', viaGovernedWrite: false, requiredGrant: 'ai.edit' }, settings) as { decision: string };
    expect(bare.decision).toBe('denied');
    const governed = await runAutomation(store as never, ctx, 'limits-check', { actionKind: 'data-edit', viaGovernedWrite: true, requiredGrant: 'ai.edit' }, settings) as { decision: string };
    expect(governed.decision).toBe('allowed');
  });
  it('PLATREV-28 stuck trace and safe replay; APPROVED-05 duplicate registry refused; APPROVED-06 dedupe', async () => {
    const old = new Date(Date.now() - 5 * 3600_000).toISOString();
    const store = fakeStore([{ id: 'inst1', item_code: 'AI-05.05', kind: 'automation-run', status: 'pending',
      payload: {}, links: [], version: 2, created_at: old, updated_at: old }]);
    const t = await runAutomation(store as never, ctx, 'observability', { instanceId: 'inst1', replay: true }, settings) as { trace: { stuck: boolean }; replay: { requiresApproval: boolean } };
    expect(t.trace.stuck).toBe(true);
    expect(t.replay.requiresApproval).toBe(true);
    const dup = await runAutomation(store as never, ctx, 'scheduler-registry', { jobKey: 'tick', schedule: '*/5 * * * *', source: 'pmo_ticks' }, settings) as { decision: string };
    expect(dup.decision).toBe('refused_duplicate_registry');
    const first = await runAutomation(store as never, ctx, 'settings-changed', { settingKey: 'ai48.automation', changeId: 'c1', summary: 'mode changed' }, settings) as { decision: string };
    const second = await runAutomation(store as never, ctx, 'settings-changed', { settingKey: 'ai48.automation', changeId: 'c1', summary: 'mode changed' }, settings) as { decision: string };
    expect(first.decision).toBe('queued_for_automation');
    expect(second.decision).toBe('duplicate_noop');
  });
});
