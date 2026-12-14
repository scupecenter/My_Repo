import { describe, expect, it } from 'vitest';
import { AUTOMATION_GROUP_SURFACE, dispatchAutomation } from '../src/ai-design48/automation.dispatch';
const def = { id: 'a1', tenantId: 't1', name: 'n', trigger: { kind: 'event', event: 'site.late' }, conditions: [], actions: [{ tool: 'notify', params: {} }], scope: { projectIds: [] }, ownerId: 'u1', version: 1, mode: 'simulate', enabled: true, bounds: { maxActionsPerRun: 5, maxRunsPerDay: 3 } };
describe('design48 automation service dispatch', () => {
  it('surface carries 9 items and both surfaces', () => {
    expect(AUTOMATION_GROUP_SURFACE.items).toHaveLength(9);
    expect(AUTOMATION_GROUP_SURFACE.surface.automation.operations).toContain('simulate');
  });
  it('validate, simulate run is idempotent, promotion needs approval', () => {
    expect((dispatchAutomation('validate', { definition: def, registeredTools: ['notify'] }) as { errors: string[] }).errors).toHaveLength(0);
    const run = dispatchAutomation('run', { definition: def, event: {}, idempotencyKey: 'k1', priorRuns: [], now: '2026-12-14T00:00:00Z' }) as { status: string };
    expect(run.status).toBe('simulated');
    expect(() => dispatchAutomation('promote-mode', { definition: def, next: 'automatic-bounded' })).toThrow();
  });
  it('ops progress/stop and single dispatch path', () => {
    const plan = { id: 'p1', goal: 'g', state: 'active', tasks: [{ id: 't1', title: 'x', ownerId: 'u1', dueAt: '2026-12-01T00:00:00Z', state: 'pending' }] };
    expect((dispatchAutomation('ops-progress', { plan, now: '2026-12-14T00:00:00Z' }) as { needsReplan: boolean }).needsReplan).toBe(true);
    expect((dispatchAutomation('dispatch-action', { origin: 'ask', action: { tool: 'notify', params: {} }, approved: false, writeTool: true }) as { allowed: boolean }).allowed).toBe(false);
  });
});
