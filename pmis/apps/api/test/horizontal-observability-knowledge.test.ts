import { describe, expect, it } from 'vitest';
import { analyzeWorkflowRuns, p95, safeReplayPlan, workflowInstanceTrace } from '../src/settings/workflow-observability';
import { knowledgeGovernanceQueue } from '../src/settings/knowledge-governance';

/**
 * Horizontal points in this carrier: workflow observability (read-only
 * analysis over runs; execution stays with the workflow/orchestration
 * engines) and knowledge governance (one queue over wiki/lessons; ownership,
 * verification and history stay with their owners). Unit tests only.
 */
describe('workflow observability', () => {
  const runs = [
    { id: 'r1', step: 'review', state: 'waiting' as const, minutesInStep: 3000, slaMinutes: 1000, slaElapsedMinutes: 900 },
    { id: 'r2', step: 'review', state: 'waiting' as const, minutesInStep: 100 },
    { id: 'r3', step: 'entry', state: 'done' as const, minutesInStep: 0, durationMinutes: 60 },
    { id: 'r4', step: 'entry', state: 'failed' as const, minutesInStep: 0, durationMinutes: 30 },
  ];

  it('is inert while off: counters only, no findings', () => {
    const report = analyzeWorkflowRuns(null, runs);
    expect(report.enabled).toBe(false);
    expect(report.findings).toEqual([]);
    expect(report.failureRate).toBe(50);
  });

  it('finds stuck runs, SLA risk and the bottleneck step', () => {
    const report = analyzeWorkflowRuns({ enabled: true, stuckAfterMinutes: 1440 }, runs);
    const kinds = report.findings.map((f) => f.kind);
    expect(kinds).toContain('stuck_run');
    expect(kinds).toContain('sla_risk');
    expect(kinds).toContain('bottleneck_step');
    expect(report.bottleneckStep).toBe('review');
  });

  it('judges a step failure rate only with enough finished runs', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: `f${i}`,
      step: 'approval',
      state: i < 5 ? ('failed' as const) : ('done' as const),
      minutesInStep: 0,
      durationMinutes: 10,
    }));
    const report = analyzeWorkflowRuns({ enabled: true, minRunsForRate: 10, failureRateAlert: 20 }, many);
    expect(report.findings.some((f) => f.kind === 'step_failure_rate' && f.subject === 'approval')).toBe(true);
    expect(p95([1, 2, 3, 4, 100])).toBe(100);
    expect(p95([])).toBeNull();
  });
});

describe('knowledge governance', () => {
  const items = [
    { id: 'p1', kind: 'wiki_page' as const, title: 'SOP A', scope: 'team1', ownerId: null, verificationOverdueDays: 45, linkCount: 0 },
    { id: 'p2', kind: 'wiki_page' as const, title: 'sop  a', scope: 'team1', ownerId: 'u1', verificationOverdueDays: null, linkCount: 2 },
    { id: 'l1', kind: 'lesson' as const, title: 'Lesson', scope: 'lessons', ownerId: 'u2', linkCount: 1, approved: false, ageDays: 60 },
    { id: 'p3', kind: 'wiki_page' as const, title: 'Fine', scope: 'team1', ownerId: 'u1', verificationOverdueDays: -5, linkCount: 3 },
  ];

  it('is inert while off: the queue is empty', () => {
    expect(knowledgeGovernanceQueue(null, items)).toEqual([]);
  });

  it('builds one prioritized queue and leaves healthy items out', () => {
    const queue = knowledgeGovernanceQueue({ enabled: true }, items);
    const actions = queue.map((q) => `${q.itemId}:${q.action}`);
    expect(actions).toContain('p1:assign_owner');
    expect(actions).toContain('p1:reverify');
    expect(actions).toContain('p1:link_orphan');
    expect(actions).toContain('p2:resolve_duplicate');
    expect(actions).toContain('l1:review_unapproved');
    expect(queue.some((q) => q.itemId === 'p3')).toBe(false);
    expect(queue[0]?.severity).toBe('high');
  });

  it('honours the admin toggles', () => {
    const queue = knowledgeGovernanceQueue(
      { enabled: true, flagOwnerless: false, flagOrphans: false, flagDuplicates: false, unapprovedLessonDays: 0 },
      items,
    );
    expect(queue.map((q) => q.action)).toEqual(['reverify']);
  });
});

describe('horizontal completion: instance trace and safe replay', () => {
  const failed = { id: 'r9', step: 'notify', state: 'failed' as const, minutesInStep: 5, trigger: 'record_created',
    trace: [{ step: 'entry', state: 'done' as const, minutes: 2 }, { step: 'notify', state: 'failed' as const, error: 'smtp down' }] };
  it('traces trigger, steps, waits and errors', () => {
    const trace = workflowInstanceTrace({ enabled: true }, failed);
    expect(trace.trigger).toBe('record_created');
    expect(trace.steps.map((s) => s.step)).toEqual(['entry', 'notify']);
    expect(trace.steps[1]?.error).toBe('smtp down');
  });
  it('replays only failed, idempotent, attempts-left runs while on', () => {
    const on = { enabled: true, replayEnabled: true, maxReplayAttempts: 3 };
    expect(safeReplayPlan(on, failed)).toMatchObject({ allowed: true, idempotencyKey: 'workflow-replay:r9', attemptsRemaining: 3 });
    expect(safeReplayPlan(null, failed).allowed).toBe(false);
    expect(safeReplayPlan(on, { ...failed, state: 'done' as const }).allowed).toBe(false);
    expect(safeReplayPlan(on, { ...failed, sideEffectCommitted: true }).allowed).toBe(false);
    expect(safeReplayPlan(on, { ...failed, attempts: 3 }).allowed).toBe(false);
  });
});
