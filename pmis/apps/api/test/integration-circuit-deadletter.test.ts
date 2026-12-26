import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  circuitAllow, circuitRecord, circuitSettings, CLOSED_SNAPSHOT,
  type CircuitSnapshot,
} from '../src/integrations/framework/circuit-breaker';
import { refreshTokens } from '../src/integrations/framework/oauth';

/**
 * Architecture item 45 (migration 99994): circuit breaker per integration,
 * automated dead-letter, visible refresh-token expiry. The event bus
 * (4298) already covered ordered retry + visible dead letters; these
 * checks pin the missing pieces and their negative paths.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '99994_integration_circuit_deadletter', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '99994_integration_circuit_deadletter.sql'), 'utf8');
const cfg = circuitSettings({ failure_threshold: 3, open_seconds: 60, half_open_probes: 1, success_threshold: 1 });

describe('circuit breaker rules (item 45)', () => {
  it('opens at the threshold, fails fast, half-opens after the timeout, closes on probe success', () => {
    let snap: CircuitSnapshot = { ...CLOSED_SNAPSHOT };
    for (let i = 0; i < 2; i += 1) {
      const r = circuitRecord(snap, cfg, false, 1_000);
      expect(r.state).toBe('closed');
      snap = r.next;
    }
    const opened = circuitRecord(snap, cfg, false, 1_000);
    expect(opened.state).toBe('open');
    expect(opened.transitioned).toBe(true);
    snap = opened.next;
    // Fail fast inside the open window (negative path).
    const denied = circuitAllow(snap, cfg, 31_000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(30);
    // Half-open probe admitted once the timeout passes; a second is refused.
    const probe = circuitAllow(snap, cfg, 61_000);
    expect(probe.allowed).toBe(true);
    expect(probe.state).toBe('half_open');
    expect(circuitAllow(probe.next, cfg, 61_000).allowed).toBe(false);
    const closed = circuitRecord(probe.next, cfg, true, 62_000);
    expect(closed.state).toBe('closed');
    expect(closed.next.consecutiveFailures).toBe(0);
  });

  it('a half-open probe failure re-opens; success resets the streak; disabled never blocks', () => {
    const half: CircuitSnapshot = {
      state: 'half_open', consecutiveFailures: 3, halfOpenProbes: 1,
      halfOpenSuccesses: 0, openedAtMs: 0,
    };
    expect(circuitRecord(half, cfg, false, 5_000).state).toBe('open');
    const streak: CircuitSnapshot = { ...CLOSED_SNAPSHOT, consecutiveFailures: 2 };
    expect(circuitRecord(streak, cfg, true, 5_000).next.consecutiveFailures).toBe(0);
    const off = circuitSettings({ enabled: false });
    expect(circuitAllow(half, off, 0).allowed).toBe(true);
    expect(circuitRecord(half, off, false, 0).state).toBe('disabled');
  });

  it('a stale half-open probe batch recovers after 2 minutes; a fresh one still blocks (item 26, #3896 fold)', () => {
    const stale: CircuitSnapshot = {
      state: 'half_open', consecutiveFailures: 3, halfOpenProbes: 1,
      halfOpenSuccesses: 0, openedAtMs: 0, updatedAtMs: 10_000,
    };
    // Inside the 2-minute window the exhausted probe batch still blocks.
    expect(circuitAllow(stale, cfg, 129_999).allowed).toBe(false);
    // At 2 minutes with no recorded outcome, one fresh probe is admitted.
    const recovered = circuitAllow(stale, cfg, 130_000);
    expect(recovered.allowed).toBe(true);
    expect(recovered.state).toBe('half_open');
    expect(recovered.next.halfOpenProbes).toBe(1);
    expect(recovered.next.updatedAtMs).toBe(130_000);
    // The recovered probe blocks a second caller again (no stampede).
    expect(circuitAllow(recovered.next, cfg, 131_000).allowed).toBe(false);
    // Proven probe successes survive recovery.
    const proven: CircuitSnapshot = { ...stale, halfOpenSuccesses: 1 };
    expect(circuitAllow(proven, cfg, 130_000).next.halfOpenSuccesses).toBe(1);
    // No timestamp, no recovery: unknown age never widens admission.
    const unknown: CircuitSnapshot = { ...stale, updatedAtMs: null };
    expect(circuitAllow(unknown, cfg, 999_999).allowed).toBe(false);
  });

  it('settings are ranged with safe defaults (negative inputs clamp, never widen)', () => {
    expect(circuitSettings(undefined)).toEqual({
      enabled: true, failure_threshold: 5, open_seconds: 60,
      half_open_probes: 1, success_threshold: 1, alert: true,
    });
    const clamped = circuitSettings({ failure_threshold: 0, open_seconds: 999_999, half_open_probes: -2 });
    expect(clamped.failure_threshold).toBe(1);
    expect(clamped.open_seconds).toBe(86400);
    expect(clamped.half_open_probes).toBe(1);
  });
});

describe('migration 99994 contract', () => {
  it('migration and db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
  });

  it('one breaker table, guarded and forced-RLS, with allow/record/defer doors', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.integration_circuit_breakers');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('integration_circuit_allow');
    expect(migration).toContain('integration_circuit_record');
    expect(migration).toContain('integration_circuit_defer');
    expect(migration).toContain("'circuit_open'");
    expect(migration).toContain('integration_circuit_opened');
    expect(migration).toContain('notify_emit');
    // Per-integration settings: link circuit policy + global fallback.
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS circuit jsonb');
    expect(migration).toContain('integration_link_circuit_cfg');
  });

  it('dead-letter automation: stamped, capped, audited, alerted on all three queues', () => {
    expect(migration).toContain('outbox_dead_letter_auto');
    expect(migration).toContain('automation_event_auto_replay');
    expect(migration).toContain('integration_delivery_auto_requeued');
    expect(migration).toContain('outbound_deadletter_auto');
    expect(migration).toContain('outbound_delivery_auto_requeued');
    expect(migration).toContain('dead_at = now()');
    // ERP interval measured from dead_at, not creation.
    expect(migration).toContain('coalesce(v.dead_at, v.created_at)');
  });

  it('refresh-token expiry is recorded and alerted, never silent', () => {
    expect(migration).toContain('oauth_refresh_status');
    expect(migration).toContain('oauth_refresh_expires_at');
    expect(migration).toContain('intfw_oauth_refresh_failed');
    expect(migration).toContain('oauth_refresh_failed');
  });
});

describe('migration 999996 stale-probe fold (item 26, #3896)', () => {
  const fold = readFileSync(
    join(__dirname, '..', 'prisma', 'migrations', '999996_meeting_handover_chain', 'migration.sql'), 'utf8');
  const foldMirror = readFileSync(join(root, 'db', 'sql', '999996_meeting_handover_chain.sql'), 'utf8');

  it('migration and db/sql mirror are byte-identical', () => {
    expect(foldMirror).toBe(fold);
  });

  it('restates integration_circuit_allow with 2-minute stale-probe recovery, doors unchanged', () => {
    expect(fold).toContain('CREATE OR REPLACE FUNCTION public.integration_circuit_allow(p_key text, p_cfg jsonb)');
    expect(fold).toContain("b.updated_at <= now() - interval '2 minutes'");
    expect(fold).toContain("'stale_probe_recovered', true");
    // The 999991 job allowlist is preserved exactly (no door widened/narrowed).
    expect(fold).toContain("'integration_send', 'outbound_send', 'ext_verify', 'erp_sync', 'external_monitor'");
  });
});

describe('oauth refresh expiry parsing', () => {
  const provider = {
    authorizeUrl: 'https://provider.example/authorize',
    tokenUrl: 'https://provider.example/token',
    clientId: 'client', scopes: [], redirectUri: 'https://app.example/callback',
  };
  it('refresh_expires_in becomes a visible refresh expiry', async () => {
    const fetchFn = async () => ({
      status: 200,
      text: async () => JSON.stringify({
        access_token: 'at', refresh_token: 'rt', expires_in: 3600, refresh_expires_in: 86400,
      }),
    });
    const before = Date.now();
    const tokens = await refreshTokens(provider, 'secret', 'rt-old', fetchFn);
    expect(tokens.refreshExpiresAt).not.toBeNull();
    expect(tokens.refreshExpiresAt!.getTime()).toBeGreaterThanOrEqual(before + 86_400_000 - 1000);
  });

  it('invalid_grant is classified expired (the visible-failure path)', async () => {
    const fetchFn = async () => ({
      status: 400,
      text: async () => JSON.stringify({ error: 'invalid_grant' }),
    });
    await expect(refreshTokens(provider, 'secret', 'rt-dead', fetchFn))
      .rejects.toMatchObject({ failure: 'invalid_grant' });
  });
});
