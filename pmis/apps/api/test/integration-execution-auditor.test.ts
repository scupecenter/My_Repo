import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUDITOR_RULES, auditorDefaultSettings, auditorSettings, auditorSettingsSchema,
  severityRank,
} from '../src/integrations/auditor/auditor-settings';

/**
 * INT-EXEC-AUDITOR (migration 202701021300): pure settings rules plus
 * the migration contract - batched scans over the existing engines, no
 * user/site cap, FORCE RLS with definer doors only, deduplicated
 * findings, auto-resolve only on a complete rule scan.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations',
    '202701021300_integration_execution_auditor', 'migration.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'db', 'sql', '202701021300_integration_execution_auditor.sql'), 'utf8');

describe('auditor settings (INT-EXEC-AUDITOR)', () => {
  it('defaults are complete, valid and every rule is on', () => {
    const d = auditorDefaultSettings();
    expect(auditorSettingsSchema.safeParse(d).success).toBe(true);
    for (const rule of AUDITOR_RULES) expect(d.rules[rule]).toBe(true);
    expect(d.batch_size).toBe(200);
  });

  it('merges a stored document over defaults and drops unknown keys', () => {
    const merged = auditorSettings({
      enabled: false, batch_size: 500, unknown_key: 'x',
      rules: { stuck_run: false, nope: true },
      thresholds: { failed_run_count: 7 },
    });
    expect(merged.enabled).toBe(false);
    expect(merged.batch_size).toBe(500);
    expect(merged.rules.stuck_run).toBe(false);
    expect(merged.rules.failed_runs).toBe(true);
    expect(merged.thresholds.failed_run_count).toBe(7);
    expect(merged.thresholds.stuck_run_minutes).toBe(120);
  });

  it('falls back to defaults for a broken stored document (negative path)', () => {
    expect(auditorSettings(null)).toEqual(auditorDefaultSettings());
    expect(auditorSettings('nope')).toEqual(auditorDefaultSettings());
    expect(auditorSettings({ batch_size: 1 })).toEqual(auditorDefaultSettings());
  });

  it('rejects out-of-range protection values at the schema', () => {
    const d = auditorDefaultSettings();
    expect(auditorSettingsSchema.safeParse({ ...d, batch_size: 9 }).success).toBe(false);
    expect(auditorSettingsSchema.safeParse({ ...d, interval_minutes: 0 }).success).toBe(false);
    expect(auditorSettingsSchema.safeParse(
      { ...d, notify_min_severity: 'loud' }).success).toBe(false);
  });

  it('ranks severities for the alert threshold', () => {
    expect(severityRank('info')).toBeLessThan(severityRank('high'));
    expect(severityRank('critical')).toBeGreaterThan(severityRank('high'));
    expect(severityRank('unknown')).toBe(2);
  });
});

describe('auditor migration contract', () => {
  it('mirror is byte-identical', () => {
    expect(mirror).toBe(migration);
  });

  it('forces RLS with no permissive policy and revokes PUBLIC', () => {
    expect(migration).toContain('ALTER TABLE public.integration_audit_findings FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('ALTER TABLE public.integration_audit_runs FORCE ROW LEVEL SECURITY');
    expect(migration).not.toContain('USING (true)');
    expect(migration).toContain('REVOKE ALL ON public.integration_audit_findings');
  });

  it('scans existing engines in bounded batches with no user/site cap', () => {
    for (const table of ['integration_runs', 'integration_deliveries', 'integration_outbox',
      'integration_conflicts', 'inbound_requests', 'outbound_deliveries',
      'integration_circuit_breakers', 'integration_identities', 'inbound_keys']) {
      expect(migration).toContain(`public.${table}`);
    }
    expect(migration).toContain('LIMIT batch');
    expect(migration).not.toMatch(/LIMIT 100\b/);
    expect(migration).not.toMatch(/LIMIT 1000\b/);
  });

  it('deduplicates findings and auto-resolves only complete rule scans', () => {
    expect(migration).toContain('ON CONFLICT (fingerprint) DO UPDATE');
    expect(migration).toContain("coalesce((seen ->> rule_name)::int, 0) < batch");
    expect(migration).toContain("'integration_auditor'");
    expect(migration).toContain('integration_resilience_alert');
    expect(migration).toContain('settings_registry');
    expect(migration).toContain('data_reset_plan');
  });
});

describe('advisory AI layer (Gemini ruling)', () => {
  it('is optional, off by default, and never a setting for execution', () => {
    const d = auditorDefaultSettings();
    expect(d.ai.enabled).toBe(false);
    expect(auditorSettingsSchema.safeParse({ ...d, ai: { ...d.ai, can_execute: true } }).success).toBe(false);
    expect(auditorSettings({ ai: { enabled: true, max_findings: 10 } }).ai)
      .toEqual({ enabled: true, max_findings: 10, max_advice_chars: 4000, language: 'auto' });
  });

  it('403 gate: explicit ai.view plus ai_read.integrations scope in the door', () => {
    expect(migration).toContain("ai_can_read('integrations')");
    expect(migration).toContain("'ai_read.integrations'");
    expect(migration).toContain('ai.view and ai_read.integrations scope required');
    expect(migration).toContain("USING ERRCODE = 'insufficient_privilege'");
  });

  it('execution refusal and HITL are hard constants, audited', () => {
    expect(migration).toContain("'can_execute', false");
    expect(migration).toContain("'hitl_required', true");
    expect(migration).toContain('integration_auditor_ai_advice');
    expect(migration).not.toContain("'can_execute', true");
  });
});
