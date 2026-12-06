import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { systemValuesGroupSchema, systemValuesPutSchema } from '../src/settings/system-values.schema';

/** SETTINGS-GAP A (migration 2785): the System values door. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2785_system_values_timing', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '2785_system_values_timing.sql'), 'utf8');
const catalogue = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(mig)![1]!) as { group: string; key: string; kind: string; min: number; max: number; default: unknown }[];

const calc = readFileSync(join(root, 'db', 'sql', '2787_system_values_calc.sql'), 'utf8');
const calcMirror = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2787_system_values_calc', 'migration.sql'), 'utf8');

describe('system values, calc group (migration 2787)', () => {
  it('mirror is identical, the catalogue keeps the timing rows and adds the five calc keys, and no table is created', () => {
    expect(calcMirror).toBe(calc);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(calc)![1]!) as { group: string; key: string; kind: string; default: unknown }[];
    expect(cat.filter((c) => c.group === 'timing').map((c) => c.key).sort()).toEqual(catalogue.map((c) => c.key).sort());
    expect(cat.filter((c) => c.group === 'calc').map((c) => c.key).sort()).toEqual(['calc.baseline_include_d1', 'calc.gate_lock_exempt_tasks', 'calc.milestone_ge_gate', 'calc.milestone_manual', 'calc.rfi_not_before_gate']);
    expect(cat.find((c) => c.key === 'calc.milestone_manual')!.default).toEqual(['MS4']);
    expect(calc).not.toMatch(/CREATE TABLE/i);
    expect(calc).toContain("calc_require_admin('admin.settings', true)");
  });
});

describe('system values, logs group (migration 2788)', () => {
  it('mirror is identical, the catalogue keeps the earlier rows and adds the two logs keys, and a bare wildcard fails the patterns', () => {
    const f = readFileSync(join(root, 'db', 'sql', '2788_system_values_logs.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2788_system_values_logs', 'migration.sql'), 'utf8')).toBe(f);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(f)![1]!) as { group: string; key: string; pattern?: string; default: string[] }[];
    expect(cat).toHaveLength(11);
    const logs = cat.filter((c) => c.group === 'logs');
    expect(logs.map((c) => c.key).sort()).toEqual(['logs.field_changes.ignore_actions', 'logs.field_changes.ignore_keys']);
    for (const c of logs) {
      const re = new RegExp(c.pattern!);
      for (const d of c.default) expect(re.test(d), d).toBe(true);
      expect(re.test('%')).toBe(false);
      expect(re.test('*')).toBe(false);
      expect(re.test('%%')).toBe(false);
    }
    expect(f).not.toMatch(/CREATE TABLE/i);
  });
});

describe('system values, misc group (migration 2789)', () => {
  it('mirror is identical, the catalogue keeps the earlier rows and adds two, and the writer checks the text kind', () => {
    const f = readFileSync(join(root, 'db', 'sql', '2789_system_values_misc.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2789_system_values_misc', 'migration.sql'), 'utf8')).toBe(f);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(f)![1]!) as { group: string; key: string; pattern?: string; default: unknown }[];
    expect(cat).toHaveLength(13);
    expect(cat.filter((c) => c.group === 'misc').map((c) => c.key).sort()).toEqual(['dashboard.health_approved_factors', 'warehouse.central_name']);
    const fac = cat.find((c) => c.key === 'dashboard.health_approved_factors')!;
    for (const d of fac.default as string[]) expect(new RegExp(fac.pattern!).test(d)).toBe(true);
    expect(new RegExp(fac.pattern!).test('Z')).toBe(false);
    expect(f).toContain("c ->> 'kind' = 'text'");
    expect(f).not.toMatch(/CREATE TABLE/i);
  });
});

describe('system values, dash group (migration 2792)', () => {
  it('mirror is identical, the catalogue keeps the earlier rows and adds the two ops windows with the former constants as defaults', () => {
    const f = readFileSync(join(root, 'db', 'sql', '2792_system_values_dash.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2792_system_values_dash', 'migration.sql'), 'utf8')).toBe(f);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(f)![1]!) as { group: string; key: string; min: number; max: number; default: number }[];
    expect(cat).toHaveLength(15);
    const d = Object.fromEntries(cat.filter((c) => c.group === 'dash').map((c) => [c.key, [c.min, c.max, c.default]]));
    expect(d).toEqual({ 'dashboard.ops_stale_days': [1, 365, 30], 'dashboard.ops_due_soon_days': [1, 90, 7] });
    expect(f).not.toMatch(/CREATE TABLE/i);
  });
});

describe('system values, dash group, curve and weekly pack (migration 2793)', () => {
  it('mirror is identical and the four numbers carry the former constants as defaults', () => {
    const f = readFileSync(join(root, 'db', 'sql', '2793_system_values_dash2.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2793_system_values_dash2', 'migration.sql'), 'utf8')).toBe(f);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(f)![1]!) as { group: string; key: string; min: number; max: number; default: number }[];
    expect(cat).toHaveLength(19);
    const d = Object.fromEntries(cat.filter((c) => c.group === 'dash').map((c) => [c.key, [c.min, c.max, c.default]]));
    expect(d).toMatchObject({ 'dashboard.curve_default_weeks': [2, 52, 12], 'dashboard.curve_max_weeks': [2, 52, 26], 'exports.weekly_pack_scurve_weeks': [4, 104, 26], 'exports.weekly_pack_top_risks': [1, 50, 10] });
    expect(f).not.toMatch(/CREATE TABLE/i);
  });
  it('the services read the settings and keep the old numbers as fallback', () => {
    const wp = readFileSync(join(__dirname, '..', 'src', 'exports', 'weekly-pack.service.ts'), 'utf8');
    const pc = readFileSync(join(__dirname, '..', 'src', 'dashboard', 'progress-curve.service.ts'), 'utf8');
    expect(wp).toContain("'exports.weekly_pack_scurve_weeks', SCURVE_WEEKS");
    expect(wp).toContain("'exports.weekly_pack_top_risks', TOP_RISKS");
    expect(pc).toContain("'dashboard.curve_max_weeks', MAX_WEEKS");
    expect(pc).toContain("'dashboard.curve_default_weeks', DEFAULT_WEEKS");
  });
});

describe('system values', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the timing catalogue has the four keys with the limits their readers clamp to', () => {
    const by = Object.fromEntries(catalogue.map((c) => [c.key, c]));
    expect(Object.keys(by).sort()).toEqual(['dashboard.snapshot_catchup_days', 'drafts.retention_days', 'invitations.expiry_hours', 'mail.retry_minutes']);
    expect([by['invitations.expiry_hours']!.min, by['invitations.expiry_hours']!.max, by['invitations.expiry_hours']!.default]).toEqual([1, 720, 72]);
    expect([by['drafts.retention_days']!.min, by['drafts.retention_days']!.max, by['drafts.retention_days']!.default]).toEqual([1, 365, 30]);
    expect([by['dashboard.snapshot_catchup_days']!.min, by['dashboard.snapshot_catchup_days']!.max, by['dashboard.snapshot_catchup_days']!.default]).toEqual([1, 31, 7]);
    expect([by['mail.retry_minutes']!.min, by['mail.retry_minutes']!.max, by['mail.retry_minutes']!.default]).toEqual([1, 1440, [1, 5, 15, 60, 240]]);
  });

  it('the readers clamp to the same limits', () => {
    const sql = (f: string) => readFileSync(join(root, 'db', 'sql', f), 'utf8');
    expect(sql('090_user_invitations.sql')).toContain('least(720');
    expect(sql('064_p10_saved_views.sql')).toContain('BETWEEN 1 AND 365');
    expect(sql('045_dashboard_owner_answers.sql')).toContain('greatest(1, least(31');
    expect(sql('054_p9_logs_mail.sql')).toContain('least(greatest(coalesce((steps ->> (m.attempts - 1))::int, 60), 1), 1440)');
  });

  it('the door is owned by pmis_definer, closed to PUBLIC and open to pmis_app, with no table', () => {
    expect(mig).toMatch(/OWNER TO pmis_definer/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION %s TO pmis_app/);
    expect(mig).not.toMatch(/CREATE TABLE/i);
    expect(mig).toContain("calc_require_admin('admin.settings', true)");
  });

  it('the PUT body is strict: a reason and at least one key', () => {
    expect(systemValuesPutSchema.safeParse({ reason: 'Because', values: { 'drafts.retention_days': 20 } }).success).toBe(true);
    expect(systemValuesPutSchema.safeParse({ reason: 'Because', values: { 'mail.retry_minutes': [1, 2] } }).success).toBe(true);
    expect(systemValuesPutSchema.safeParse({ reason: 'Because', values: {} }).success).toBe(false);
    expect(systemValuesPutSchema.safeParse({ reason: '', values: { a: 1 } }).success).toBe(false);
    expect(systemValuesPutSchema.safeParse({ reason: 'Because', values: { a: 1 }, extra: 1 }).success).toBe(false);
    expect(systemValuesGroupSchema.safeParse('timing').success).toBe(true);
    expect(systemValuesGroupSchema.safeParse('../x').success).toBe(false);
  });
});

describe('system values, dash group, risk band limits (migration 2795, SET-GAP-G)', () => {
  it('mirror is identical, the catalogue keeps the earlier rows and adds the risk band limits with the owner default', () => {
    const f = readFileSync(join(root, 'db', 'sql', '2795_system_values_risk.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2795_system_values_risk', 'migration.sql'), 'utf8')).toBe(f);
    const cat = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(f)![1]!) as { group: string; key: string; kind: string; min?: number; max?: number; min_items?: number; max_items?: number; default: unknown }[];
    expect(cat).toHaveLength(20);
    const row = cat.find((c) => c.key === 'dashboard.risk_band_limits')!;
    expect(row).toMatchObject({ group: 'dash', kind: 'int_list', min: 1, max: 25, min_items: 3, max_items: 3, default: [4, 9, 16] });
    expect(f).not.toMatch(/CREATE TABLE/i);
  });
});
