import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_ACTIVATION_CONTRACTS, configHash, enableDecision, secretExpiryWarning,
  weeklyTestDue,
} from '../src/integrations/framework/connector-activation-contract';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312302_con16_connector_activation.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312302_con16_connector_activation/migration.sql'),
  'utf8');
const now = new Date('2026-12-31T12:00:00Z');
const fresh = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

describe('CON-16 one activation path for all connectors', () => {
  it('every connector declares the common contract', () => {
    expect(ALL_ACTIVATION_CONTRACTS.length).toBeGreaterThanOrEqual(20);
    for (const c of ALL_ACTIVATION_CONTRACTS) {
      expect(c.fields).toBeDefined();
      expect(c.secretFields).toBeDefined();
      expect(c.test).toContain('/test');
      expect(c.activate).toContain('/enable');
      expect(c.deactivate).toContain('/disable');
      expect(c.health).toContain('/health');
      expect('job_code' in c).toBe(true);
    }
    // The formerly weak gates are in the same table.
    for (const key of ['slack', 'zoom', 'sharepoint', 'esign', 'smtp', 'jira']) {
      expect(ALL_ACTIVATION_CONTRACTS.some((c) => c.key === key)).toBe(true);
    }
  });

  it('table-driven: wrong key/config refused, right key enables, stale refused', () => {
    for (const c of ALL_ACTIVATION_CONTRACTS) {
      const cfg = Object.fromEntries(c.fields.map((f) => [f, 'value']));
      const goodHash = configHash(cfg, c.secretFields);
      const wrongHash = configHash({ ...cfg, __wrong_key: 'x' }, c.secretFields);
      // Wrong key / changed config: the passed test no longer matches.
      expect(enableDecision(
        { config_hash: goodHash, status: 'ok', tested_at: fresh }, wrongHash, now),
      ).toEqual({ allowed: false, reason: 'config_changed_since_test' });
      // Failed test never enables.
      expect(enableDecision(
        { config_hash: goodHash, status: 'failed', tested_at: fresh }, goodHash, now).allowed,
      ).toBe(false);
      // No test never enables.
      expect(enableDecision(null, goodHash, now).allowed).toBe(false);
      // Right key, fresh test of the same hash: enables.
      expect(enableDecision(
        { config_hash: goodHash, status: 'ok', tested_at: fresh }, goodHash, now),
      ).toEqual({ allowed: true });
      // Same hash but 24h+ old: refused.
      const stale = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString();
      expect(enableDecision(
        { config_hash: goodHash, status: 'ok', tested_at: stale }, goodHash, now),
      ).toEqual({ allowed: false, reason: 'test_too_old' });
    }
  });

  it('config hash is order-free and secret rotation invalidates it', () => {
    expect(configHash({ a: 1, b: 2 }, ['k'])).toBe(configHash({ b: 2, a: 1 }, ['k']));
    expect(configHash({ a: 1 }, ['k'])).not.toBe(configHash({ a: 1 }, []));
    expect(configHash({ a: 1 }, ['k'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('weekly test due after 7 days; secret expiry warns at 30/7 days', () => {
    expect(weeklyTestDue(null, now)).toBe(true);
    expect(weeklyTestDue({ config_hash: 'x', status: 'ok', tested_at: fresh }, now)).toBe(false);
    expect(secretExpiryWarning(null, now)).toBe('missing');
    expect(secretExpiryWarning('2027-01-20', now)).toBe('warn_30d');
    expect(secretExpiryWarning('2027-01-05', now)).toBe('warn_7d');
    expect(secretExpiryWarning('2026-12-01', now)).toBe('expired');
    expect(secretExpiryWarning('2027-06-01', now)).toBe('ok');
  });

  it('migration+mirror identical; gate, same-transaction job, seeded OFF', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('connector_enable_with_job');
    expect(sql).toContain("interval '24 hours'");
    expect(sql).toContain('secret_expires_at date NOT NULL');
    expect(sql).toContain("'connector_weekly_test'");
    expect(sql).toContain("'weekly',false");
    expect(sql).toContain('connector_dead_letter_replay');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
  });
});
