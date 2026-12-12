import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 9129 (P-H4): the record-action function is reachable only through alert_rule_notify (definer), never by the application role. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const FN = 'public.automation_run_record_actions(uuid, text, jsonb, text, text)';

describe('automation_run_record_actions door', () => {
  it('pmis_app cannot execute it; the definer and the notifier can', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', '${FN}', 'EXECUTE') AS app, has_function_privilege('pmis_definer', '${FN}', 'EXECUTE') AS definer,
      has_function_privilege('pmis_app', 'public.alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text)', 'EXECUTE') AS notify`);
    expect(r.rows[0]).toEqual({ app: false, definer: true, notify: true });
  });
  it('a transition is limited to path states', async () => {
    const r = await db.query(`SELECT prosrc FROM pg_proc WHERE oid = '${FN}'::regprocedure`);
    expect(r.rows[0].prosrc).toContain("to_st IN ('entry','in_review')");
  });
  it('alert_rule_notify refuses an application session outside the signed alert_rules job', async () => {
    const r = await db.query(`SELECT prosrc FROM pg_proc WHERE oid = 'public.alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text)'::regprocedure`);
    expect(r.rows[0].prosrc).toContain('NOT public.app_ctx_legacy()');
    expect(r.rows[0].prosrc).toContain("public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'");
    expect(r.rows[0].prosrc).toContain("public.app_ctx_get('job_name') IS DISTINCT FROM 'alert_rules'");
  });
  it('automation_action_enabled is not executable by the application role', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', 'public.automation_action_enabled(text)', 'EXECUTE') AS app, has_function_privilege('pmis_definer', 'public.automation_action_enabled(text)', 'EXECUTE') AS definer`);
    expect(r.rows[0]).toEqual({ app: false, definer: true });
  });
});
