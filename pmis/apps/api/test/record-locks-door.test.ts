import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(join(__dirname, '../../../db/sql/1116_record_locks.sql'), 'utf8');
const col = readFileSync(join(__dirname, '../../../db/sql/1117_record_column_locks.sql'), 'utf8');

describe('record_locks_json door and worker', () => {
  it('the app-granted door needs an actor or a signed job and calls the worker', () => {
    const door = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION record_locks_json() '));
    const body = door.slice(0, door.indexOf('END $$;'));
    expect(body).toContain('public.app_actor() IS NULL');
    expect(body).toContain("public.app_ctx_get('job_name') IS NULL");
    expect(body).not.toContain("app_ctx() ->> 'job_name'");
    expect(body).toContain('record_locks_json_worker()');
  });
  it('the guard, the admin save and the column-lock guard use the worker, and the worker is not granted to app roles', () => {
    expect(sql).toContain("s := public.record_locks_json_worker();");
    expect(col).toContain("s := public.record_locks_json_worker();");
    expect(col).not.toMatch(/public\.record_locks_json\(\)/);
    const grant = sql.slice(sql.lastIndexOf('GRANT EXECUTE ON FUNCTION record_lock_kinds()'));
    expect(grant.slice(0, grant.indexOf('TO pmis_app'))).not.toContain('record_locks_json_worker');
  });
});
