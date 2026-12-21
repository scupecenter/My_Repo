import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_OPS_DEFAULTS, AUTOMATION_SURFACE, BACKGROUND_SERVICES, OPERATIONS_SURFACE,
  modeTransition, planRun, progressReport, serviceMayRun, stopAutomation, stopOperationsTask,
  surfaceVisible, validateAutomationDef, validateRunLog, type AutomationDef, type PlanTask,
} from '../src/automation-ops/ai-automation-ops.rules';

const def: AutomationDef = {
  key: 'overdue.remind', version: 1, owner: 'ops', scope: 'project:pmis',
  trigger: { kind: 'schedule', detail: 'daily 08:00' }, conditions: ['due<today'],
  tool_keys: ['notify.send'], mode: 'dry_run',
  limits: { max_actions_per_day: 100, max_records_per_run: 50 }, enabled: true,
};
const tasks: PlanTask[] = [
  { key: 't1', title: 'collect', owner: 'a', due: '2026-12-10T00:00:00Z', depends_on: [], state: 'done', evidence_ids: ['e1'] },
  { key: 't2', title: 'review', owner: 'b', due: '2026-12-11T00:00:00Z', depends_on: ['t1'], state: 'blocked', blocked_reason: 'missing input', evidence_ids: [] },
  { key: 't3', title: 'close', owner: 'a', due: '2026-12-20T00:00:00Z', depends_on: ['t2'], state: 'pending', evidence_ids: [] },
];
describe('SYS-09/AI-05/SURF-01/SURF-02 (off by default)', () => {
  it('defaults off; background services independent and UI-free (SYS-09)', () => {
    expect(Object.values(AI_AUTOMATION_OPS_DEFAULTS).every((s) => s.enabled === false)).toBe(true);
    expect(BACKGROUND_SERVICES.every((s) => s.runs_without_ui)).toBe(true);
    expect(serviceMayRun({ automation_engine: true }, 'automation_engine')).toBe(true);
    expect(serviceMayRun({ automation_engine: true }, 'operations_manager')).toBe(false);
  });
  it('AI-05.01 definition validation: registered tools only, owner/scope/limits', () => {
    expect(validateAutomationDef(def, ['notify.send'])).toEqual([]);
    expect(validateAutomationDef({ ...def, tool_keys: ['raw.sql'] }, ['notify.send'])).toContain('unregistered_tool:raw.sql');
    expect(validateAutomationDef({ ...def, owner: '' }, ['notify.send'])).toContain('owner_required');
  });
  it('AI-05.02 modes: dry-run simulates, promotion needs approval, high impact always gated', () => {
    expect(planRun(def, false)).toEqual({ execute: false, simulate_only: true, needs_approval: false });
    expect(modeTransition('dry_run', 'automatic_within_limits').ok).toBe(false);
    expect(modeTransition('dry_run', 'approval_each_time', { approved_by: 'u1', note: 'pilot ok' }).ok).toBe(true);
    expect(modeTransition('automatic_within_limits', 'dry_run').ok).toBe(true);
    expect(planRun({ ...def, mode: 'automatic_within_limits' }, true).needs_approval).toBe(true);
    expect(planRun({ ...def, mode: 'automatic_within_limits' }, false).execute).toBe(true);
  });
  it('AI-05.05 run log completeness and stopping one automation only', () => {
    expect(validateRunLog({ automation_key: def.key, started_at: '2026-12-14T00:00:00Z', trigger_detail: 'schedule', read_record_ids: ['r1'], decision: 'remind', actions: ['notify'], results: ['sent'], errors: [], idempotency_key: 'k1' })).toEqual([]);
    expect(validateRunLog({ automation_key: def.key, started_at: '', trigger_detail: '', read_record_ids: [], decision: '', actions: ['x'], results: [], errors: [], idempotency_key: '' }).length).toBeGreaterThan(0);
    const stopped = stopAutomation([def, { ...def, key: 'other.auto' }], def.key);
    expect(stopped[0]?.enabled).toBe(false); expect(stopped[1]?.enabled).toBe(true);
  });
  it('AI-05.09 progress and AI-05.11 stop report', () => {
    const p = progressReport(tasks, '2026-12-14T00:00:00Z');
    expect(p.done).toEqual(['t1']); expect(p.overdue).toEqual(['t2']);
    expect(p.blocked).toEqual([{ key: 't2', reason: 'missing input' }]);
    expect(p.percent_done).toBe(33); expect(p.needs_replan).toBe(true);
    const s = stopOperationsTask(tasks);
    expect(s.executed).toEqual(['t1']); expect(s.not_executed).toEqual(['t2', 't3']);
  });
  it('SURF-01/02 full surfaces, permission-gated and off by default', () => {
    expect(AUTOMATION_SURFACE.actions).toEqual(expect.arrayContaining(['simulate', 'versions', 'dlq', 'limits']));
    expect(OPERATIONS_SURFACE.actions).toEqual(expect.arrayContaining(['approval_points', 'escalation', 'closure_report']));
    expect(surfaceVisible(AUTOMATION_SURFACE, false, ['automation.manage'])).toBe(false);
    expect(surfaceVisible(AUTOMATION_SURFACE, true, [])).toBe(false);
    expect(surfaceVisible(OPERATIONS_SURFACE, true, ['operations.manage'])).toBe(true);
  });
});
