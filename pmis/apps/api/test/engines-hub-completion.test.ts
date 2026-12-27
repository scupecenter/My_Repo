import { describe, expect, it } from 'vitest';
import { assessRegistry, doorMigrationPlan, qualityGate, hubHealth, retryPlan, replayDecision, HUB_DEFAULTS } from '../src/engines-hub/hub.rules';
import { runHub, HUB_OPS } from '../src/engines-hub/hub.dispatch';

const entries = [
  { concern: 'calendar' as const, sharedDoor: 'calendar_engine', legacyDoors: [], switchEnabled: true, consumers: ['settings', 'my-work'] },
  { concern: 'comments' as const, sharedDoor: 'comment_post', legacyDoors: ['wf_add_comment', 'reg_add_comment'], switchEnabled: false, consumers: ['task', 'register'] },
  { concern: 'data_quality' as const, sharedDoor: 'data_quality_report', legacyDoors: [], switchEnabled: true, consumers: ['reports', 'settings'] },
];
const thresholds = { lagWarnMinutes: 60, lagCriticalMinutes: 240, errorRateWarnPct: 5, errorRateCriticalPct: 20, deadLetterWarn: 1 };

describe('engines-hub completion (APPROVED-12 + PLATREV-26)', () => {
  it('registry: one owner per concern, switch states explicit', () => {
    const r = assessRegistry(entries);
    expect(r.unified).toBe(true);
    expect(r.concerns.find((c) => c.concern === 'comments')?.state).toBe('unified_off_legacy');
    expect(assessRegistry([...entries, entries[1]!]).unified).toBe(false);
    expect(assessRegistry(entries.slice(0, 2)).blockers.join(' ')).toContain('data_quality');
  });

  it('door migration needs parity and keeps rollback', () => {
    expect(doorMigrationPlan(entries[1]!, false).safe).toBe(false);
    const plan = doorMigrationPlan(entries[1]!, true);
    expect(plan.safe).toBe(true);
    expect(plan.rollback.join(' ')).toContain('legacy doors run exactly as before');
  });

  it('quality gate blocks disabled required checks and excess findings', () => {
    expect(qualityGate(['a'], ['a', 'b'], 0, 0).pass).toBe(false);
    expect(qualityGate(['a', 'b'], ['a', 'b'], 3, 2).pass).toBe(false);
    expect(qualityGate(['a', 'b'], ['a', 'b'], 1, 2).pass).toBe(true);
  });

  it('hub health: off by default, lag/error/dead-letter alerts, score', () => {
    const r = hubHealth([
      { kind: 'jira', enabled: false, lastSyncAt: null, lagMinutes: null, attempts: 0, errors: 0, deadLetters: 0 },
      { kind: 'erp', enabled: true, lastSyncAt: '2026-12-14T00:00:00Z', lagMinutes: 300, attempts: 100, errors: 30, deadLetters: 2 },
      { kind: 'scim', enabled: true, lastSyncAt: '2026-12-14T00:00:00Z', lagMinutes: 5, attempts: 100, errors: 1, deadLetters: 0 },
    ], thresholds);
    expect(r.counts).toEqual({ total: 3, off: 1, healthy: 1, warning: 0, critical: 1 });
    expect(r.alerts.length).toBeGreaterThanOrEqual(3);
  });

  it('retry backoff is capped and exhaustion dead-letters', () => {
    expect(retryPlan(0, 30, 3600, 5).delaySeconds).toBe(30);
    expect(retryPlan(10, 30, 3600, 20).delaySeconds).toBeLessThanOrEqual(3600);
    expect(retryPlan(5, 30, 3600, 5).action).toBe('dead_letter');
  });

  it('replay is guarded: human, idempotency, limit, enabled, valid payload', () => {
    const ok = { connectorEnabled: true, humanApproved: true, replayCount: 0, replayMaxPerLetter: 3, idempotencyKeyPresent: true, payloadStillValid: true };
    expect(replayDecision(ok).allowed).toBe(true);
    expect(replayDecision({ ...ok, humanApproved: false }).allowed).toBe(false);
    expect(replayDecision({ ...ok, idempotencyKeyPresent: false }).allowed).toBe(false);
    expect(replayDecision({ ...ok, replayCount: 3 }).allowed).toBe(false);
  });

  it('dispatch: every op runs, forged scope rejected', () => {
    expect(HUB_OPS).toHaveLength(6);
    expect(runHub('engine_registry', { entries }, HUB_DEFAULTS).unified).toBe(true);
    expect(runHub('hub_health', { samples: [] }, HUB_DEFAULTS).counts).toMatchObject({ total: 0 });
    expect(() => runHub('hub_health', { samples: [], user_id: 'x' }, HUB_DEFAULTS)).toThrow();
    expect(() => runHub('nope', {}, HUB_DEFAULTS)).toThrow();
  });
});
