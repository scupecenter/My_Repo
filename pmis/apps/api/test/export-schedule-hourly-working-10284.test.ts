import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** C1-7 (migration 10284): "every working hour" schedule cadence. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const read = (n: string) => readFileSync(join(__dirname, '..', 'prisma', 'migrations', n, 'migration.sql'), 'utf8');
const mirror = (n: string) => readFileSync(join(root, 'db', 'sql', `${n}.sql`), 'utf8');
const m = read('10284_export_schedule_hourly_working');

describe('every working hour 10284', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10284_export_schedule_hourly_working')).toBe(m);
  });
  it('seeds Sunday to Thursday, 08:00 to 16:00, Africa/Tripoli, no holidays', () => {
    expect(m).toContain(`'org.working_hours'`);
    expect(m).toContain(`"days": [0, 1, 2, 3, 4]`);
    expect(m).toContain(`"start_time": "08:00"`);
    expect(m).toContain(`"end_time": "16:00"`);
    expect(m).toContain(`"timezone": "Africa/Tripoli"`);
    expect(m).toContain(`"holidays": []`);
  });
  it('the working-hour helper advances hour by hour and skips outside hours and holidays', () => {
    expect(m).toContain('export_schedule_next_working_hour');
    expect(m).toContain(`date_trunc('hour', p_after) + interval '1 hour'`);
    expect(m).toContain('lt >= start_t AND lt < end_t');
    expect(m).toContain(`to_char(ld, 'YYYY-MM-DD') = ANY(holidays)`);
    expect(m).toContain('8760');
  });
  it('the next-runs function returns the next N runs, default 5 and at most 10', () => {
    expect(m).toContain('export_schedule_next_runs');
    expect(m).toContain('least(greatest(coalesce(p_n, 5), 1), 10)');
    expect(m).toContain(`jsonb_build_object('runs', runs)`);
  });
  it('patches export_schedule_next in place so hourly_working delegates and daily, weekly, monthly are untouched', () => {
    expect(m).toContain(`pg_get_functiondef('public.export_schedule_next(jsonb,timestamptz)'::regprocedure)`);
    expect(m).toContain('RETURN public.export_schedule_next_working_hour(p_item, p_after);');
    expect(m).toContain('the daily branch was not found');
  });
  it('patches export_schedule_save in place to accept the hourly_working cadence', () => {
    expect(m).toContain(`pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure)`);
    expect(m).toContain(`cad NOT IN (''daily'', ''weekly'', ''monthly'', ''hourly_working'')`);
    expect(m).toContain('daily, weekly, monthly or every working hour.');
  });
  it('the working-hours setter is System Admin only, with reason, step-up, If-Match and audit', () => {
    expect(m).toContain('admin_set_org_working_hours');
    expect(m).toContain('app_actor_is_system_admin()');
    expect(m).toContain('calc_require_reason(p_reason)');
    expect(m).toContain('app_ctx_stepup()');
    expect(m).toContain(`log_audit_write('org_working_hours_update'`);
  });
  it('validates days, times, time zone and holidays', () => {
    expect(m).toContain('One to seven weekdays, 0 (Sunday) to 6.');
    expect(m).toContain('A start time before the end time, HH:MM.');
    expect(m).toContain('A known time zone.');
    expect(m).toContain('Dates as YYYY-MM-DD.');
  });
  it('every function is closed to PUBLIC and the API-called ones are granted to pmis_app', () => {
    expect(m).toContain('REVOKE ALL ON FUNCTION');
    expect(m).toContain('GRANT EXECUTE ON FUNCTION');
    expect(m).toContain('TO pmis_app');
    expect(m).toContain('org_working_hours_json(), admin_set_org_working_hours(integer[], text, text, text, text[], text, integer), export_schedule_next_runs(jsonb, timestamptz, integer) TO pmis_app');
  });
  it('uses generic names only', () => {
    for (const name of ['GS' + 'DN', 'Al-' + 'Jeel', 'GE' + 'COL', 'HL' + 'C']) expect(m).not.toContain(name);
  });
});
