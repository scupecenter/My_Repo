import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { highRiskActionDeleteSchema, highRiskActionSchema } from '../src/settings/high-risk-actions.schema';

const good = {
  action_key: 'settings.data_reset',
  risk_level: 'critical',
  countdown_seconds: 10,
  confirm_required: true,
  reason_required: true,
  step_up_required: true,
  title_en: 'Clear test data',
  title_ar: 'مسح بيانات التجربة',
  reason: 'The reset flow is destructive',
} as const;

describe('C2-8 high-risk registry request contract', () => {
  it('accepts a full row, and a row without a countdown (the door fills the level default)', () => {
    expect(highRiskActionSchema.parse(good).risk_level).toBe('critical');
    const { countdown_seconds: _c, ...noCountdown } = good;
    const r = highRiskActionSchema.parse(noCountdown);
    expect(r.countdown_seconds).toBeUndefined();
  });
  it('refuses a bad action key, a bad level, a countdown outside 0..120 and a missing reason or title', () => {
    expect(() => highRiskActionSchema.parse({ ...good, action_key: 'Data Reset' })).toThrow();
    expect(() => highRiskActionSchema.parse({ ...good, risk_level: 'medium' })).toThrow();
    expect(() => highRiskActionSchema.parse({ ...good, countdown_seconds: 121 })).toThrow();
    expect(() => highRiskActionSchema.parse({ ...good, countdown_seconds: -1 })).toThrow();
    const { reason: _r, ...noReason } = good;
    expect(() => highRiskActionSchema.parse(noReason)).toThrow();
    const { title_ar: _t, ...noTitle } = good;
    expect(() => highRiskActionSchema.parse(noTitle)).toThrow();
  });
  it('the delete needs a reason', () => {
    expect(highRiskActionDeleteSchema.parse({ reason: 'No longer destructive' }).reason).toBe('No longer destructive');
    expect(() => highRiskActionDeleteSchema.parse({})).toThrow();
  });
});

describe('C2-8 high-risk registry migration (10380)', () => {
  it('the db/sql mirror and the Prisma migration are byte-identical', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/10380_high_risk_actions.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '../prisma/migrations/10380_high_risk_actions/migration.sql'), 'utf8')).toBe(sql);
  });
  it('creates the registry table, the three doors and the seed, with the audit and the per-level defaults', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/10380_high_risk_actions.sql'), 'utf8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS high_risk_actions');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION high_risk_actions_json()');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION admin_set_high_risk_action(');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION admin_delete_high_risk_action(');
    expect(sql).toContain("log_audit_write('high_risk_action_update'");
    expect(sql).toContain("log_audit_write('high_risk_action_delete'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    // the seed: the destructive flows that exist on main (no highRisk call site exists to migrate from)
    for (const key of ["'settings.data_reset'", "'registers.record_void'", "'settings.dlp_publish'", "'users.user_delete'"]) {
      expect(sql).toContain(key);
    }
    // per-level countdown defaults: critical 10, high 5
    expect(sql).toContain('WHEN p_risk_level = \'critical\' THEN 10 ELSE 5');
  });
  it('the seed never leaves a high-risk action without a registry row: every seeded key is in the table insert', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/10380_high_risk_actions.sql'), 'utf8');
    const seed = sql.split('INSERT INTO high_risk_actions')[1]?.split('ON CONFLICT')[0] ?? '';
    for (const key of ['settings.data_reset', 'registers.record_void', 'settings.dlp_publish', 'users.user_delete']) {
      expect(seed).toContain(`('${key}'`);
    }
  });
});
