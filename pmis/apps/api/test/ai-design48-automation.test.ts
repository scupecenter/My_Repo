import { describe, expect, it } from 'vitest';
import { dispatchAction, opsProgress, promoteMode, runAutomation, stopOpsPlan, validateAutomation, type AutomationDefinition } from '../src/ai-design48/automation';
const def: AutomationDefinition = {
  id: 'a1', tenantId: 't1', name: 'late sites', trigger: { kind: 'threshold', metric: 'late', operator: '>', value: 5 },
  conditions: [{ field: 'region', equals: 'west' }], actions: [{ tool: 'notify-owner', params: {} }],
  scope: { projectIds: ['p1'] }, ownerId: 'u1', version: 1, mode: 'simulate', enabled: true,
  bounds: { maxActionsPerRun: 10, maxRunsPerDay: 5 },
};
describe('design48 automation', () => {
  it('AI-05.01/02 validates definition and gates mode promotion', () => {
    expect(validateAutomation(def, ['notify-owner'])).toEqual([]);
    expect(validateAutomation(def, [])).toContain('unregistered tool notify-owner');
    expect(() => promoteMode(def, 'automatic-bounded')).toThrow();
    expect(promoteMode(def, 'approve-each', { by: 'u9', at: '2026-12-14T00:00:00Z', note: 'ok' }).version).toBe(2);
  });
  it('AI-05.02/05 simulate executes nothing and idempotency stops duplicates', () => {
    const run = runAutomation(def, { region: 'west' }, 'k1', [], '2026-12-14T10:00:00Z');
    expect(run.status).toBe('simulated'); expect(run.executedActions).toEqual([]);
    expect(runAutomation(def, { region: 'west' }, 'k1', [run], '2026-12-14T11:00:00Z').error).toContain('duplicate');
    const auto = { ...def, mode: 'automatic-bounded' as const };
    expect(runAutomation(auto, { region: 'west' }, 'k2', [], '2026-12-14T10:00:00Z').status).toBe('executed');
  });
  it('AI-05.09/11 progress, late/blocked and stop report', () => {
    const plan = { id: 'pl1', goal: 'g', state: 'active' as const, tasks: [
      { id: 't1', title: 'a', ownerId: 'u1', dueAt: '2026-12-13T00:00:00Z', state: 'done' as const },
      { id: 't2', title: 'b', ownerId: 'u1', dueAt: '2026-12-13T00:00:00Z', state: 'blocked' as const },
    ] };
    const p = opsProgress(plan, '2026-12-14T00:00:00Z');
    expect(p.percent).toBe(50); expect(p.late).toHaveLength(1); expect(p.needsReplan).toBe(true);
    expect(stopOpsPlan(plan).report).toEqual({ done: ['t1'], notDone: ['t2'] });
  });
  it('INT-05 single action path requires approval for writes from every origin', () => {
    for (const origin of ['ask', 'automation', 'ops-manager'] as const) {
      expect(dispatchAction(origin, { tool: 'x', params: {} }, { approved: false, writeTool: true }).allowed).toBe(false);
      expect(dispatchAction(origin, { tool: 'x', params: {} }, { approved: true, writeTool: true }).allowed).toBe(true);
    }
  });
});
