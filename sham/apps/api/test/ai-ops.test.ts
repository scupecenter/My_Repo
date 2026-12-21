import { describe, expect, it } from 'vitest';
import { detectLoops, planOps } from '../src/ai/ai-ops';

/** AI-05 operations manager + NL automation draft: draft only, historical simulation, loops, requester-only, safe retry. */
describe('AI ops/automation draft (AI-05)', () => {
  it('produces a multi-step draft with preview and approval, executing nothing', () => {
    const p = planOps('When a task is overdue, notify the owner and comment', {
      requester_id: 'u1',
      history: [
        { at: '2026-01-01', kind: 'on_threshold', record_id: 't1' },
        { at: '2026-01-02', kind: 'on_threshold', record_id: 't2' },
        { at: '2026-01-03', kind: 'other', record_id: 't3' },
      ],
    });
    expect(p.status).toBe('draft');
    expect(p.executed).toBe(false);
    expect(p.enabled).toBe(false);
    expect(p.mode).toBe('simulate_only');
    expect(p.requester_scope).toBe('requester_only');
    expect(p.simulation.basis).toBe('historical_events');
    expect(p.simulation.records_affected).toBe(2);
    expect(p.steps.some((s) => s.kind === 'preview')).toBe(true);
    expect(p.steps.some((s) => s.kind === 'approval' && s.approval_required)).toBe(true);
    expect(p.steps.every((s) => s.idempotency_key.startsWith('ops-'))).toBe(true);
    // Same requester + instruction replays the same idempotency keys (safe retry / no double run).
    const again = planOps('When a task is overdue, notify the owner and comment', { requester_id: 'u1' });
    expect(again.steps.map((s) => s.idempotency_key)).toEqual(p.steps.map((s) => s.idempotency_key));
  });
  it('high-impact actions stop at approval and are never retried automatically', () => {
    const p = planOps('Every day delete old records and approve payments', { requester_id: 'u1' });
    expect(p.impact.risk).toBe('high');
    expect(p.impact.high_impact_actions).toContain('delete');
    const exec = p.steps.find((s) => s.kind === 'execute');
    expect(exec?.approval_required).toBe(true);
    expect(exec?.retry.safe).toBe(false);
    expect(exec?.retry.max_attempts).toBe(1);
    expect(p.conflicts.some((c) => c.includes('never automated'))).toBe(true);
  });
  it('detects automation loops and conflicts with existing automations', () => {
    expect(detectLoops([{ id: 'a1', trigger: 'create_record', action: 'on_event' }], { trigger: 'on_event', action: 'create_record' })
      .some((l) => l.includes('loop'))).toBe(true);
    const p = planOps('When a record arrives, create a follow-up', {
      requester_id: 'u1',
      existing: [{ id: 'a9', trigger: 'on_event', action: 'create_record' }],
    });
    expect(p.conflicts.some((c) => c.includes('a9'))).toBe(true);
    expect(p.loops.length).toBeGreaterThan(0);
  });
});
