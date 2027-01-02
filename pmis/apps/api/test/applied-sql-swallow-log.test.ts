import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * P1 applied-SQL forward fix (202701011815): none of the 21 final definitions
 * carries the swallowed-exception pattern in pg_proc, the logging helper
 * writes the SQLSTATE/SQLERRM row and never blocks, a malformed trusted
 * network still matches nothing, and the re-asserted settings-health job
 * row exists. The 66 historical file rows stay in the applied migrations
 * and mirrors by design; this measures the runtime bodies.
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const FINAL_DEFINITIONS = [
  'public.log_ip_trusted(text)',
  'public.export_schedule_mark_attempt(uuid,uuid,text,boolean)',
  'public.report_calendar_missed_alerts()',
  'public.perf_raise_alert(text,text,text,text,integer,integer,jsonb,integer)',
  'public.auto_sla_alert_record(text,text,text,timestamptz,integer,text,uuid,text)',
  'public.pmo_control_tower_scan()',
  'public.pmo_demand_create_project(uuid,uuid,boolean)',
  'public.pmo_milestone_post_ledger(uuid)',
  'public.settings_health_run()',
  'public.itsm_ticket_enqueue()',
  'public.ai_visual_enqueue_run()',
  'public.client_error_report(text,text,text)',
  'public.attendance_read_scope()',
  'public.attendance_notify(jsonb,text,uuid,uuid[],text)',
  'public.admin_delete_sso_settings(text,integer)',
  'public.admin_set_sso_settings(jsonb,text,integer)',
  'public.saml_idp_save(uuid,jsonb,text,integer)',
  'public.saml_idp_delete(uuid,text,integer)',
  'public.admin_allow_sso_link(uuid,text,boolean,text)',
  'public.pmo_monte_carlo_run_create(uuid,integer,integer,bigint,jsonb,jsonb,text)',
  'public.attendance_field_link_on_insert()',
];

describe('applied-SQL swallow log (202701011815)', () => {
  it('no final definition swallows in pg_proc', async () => {
    for (const sig of FINAL_DEFINITIONS) {
      // A definition wrapped by 202612282203 keeps its original body in
      // <name>_arc19_core; the wrapper alone proves nothing.
      const coreSig = sig.replace(
        /^public\.([a-z0-9_]+)\(/,
        'public.$1_arc19_core(',
      );
      for (const checkSig of [sig, coreSig]) {
        const r = await db.query(
          `SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)`,
          [checkSig],
        );
        if (checkSig === coreSig && r.rows.length === 0) continue;
        expect(r.rows.length, checkSig).toBe(1);
        expect(
          /exception\s+when\s+others\s+then\s+null\s*;/i.test(
            r.rows[0].prosrc,
          ),
          checkSig,
        ).toBe(false);
      }
    }
  });

  it('the helper logs SQLSTATE and SQLERRM and PUBLIC cannot execute it', async () => {
    const acl = await db.query(
      `SELECT has_function_privilege('public',
         'public.swallowed_error_log(text,text,text,text)', 'execute') AS pub`,
    );
    expect(acl.rows[0].pub).toBe(false);
    await db.query('BEGIN');
    try {
      await db.query(
        `SELECT public.swallowed_error_log('probe_function', 'probe step', '42501', 'probe failure')`,
      );
      const r = await db.query(
        `SELECT context FROM public.system_log
          WHERE source = 'swallowed_error_logged'
            AND context ->> 'function' = 'probe_function'`,
      );
      expect(r.rows.length).toBe(1);
      expect(r.rows[0].context.sqlstate).toBe('42501');
      expect(r.rows[0].context.sqlerrm).toBe('probe failure');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('a malformed trusted network matches nothing and a valid one still matches', async () => {
    await db.query('BEGIN');
    try {
      await db.query(
        `INSERT INTO public.settings (key, value, updated_at)
         VALUES ('security_alerts', '{"trusted_networks":["not-a-cidr","10.20.0.0/16"]}'::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      );
      const inside = await db.query(
        `SELECT public.log_ip_trusted('10.20.3.4') AS ok`,
      );
      expect(inside.rows[0].ok).toBe(true);
      const outside = await db.query(
        `SELECT public.log_ip_trusted('192.0.2.9') AS ok`,
      );
      expect(outside.rows[0].ok).toBe(false);
      const malformed = await db.query(
        `SELECT public.log_ip_trusted('not-an-address') AS ok`,
      );
      expect(malformed.rows[0].ok).toBe(false);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the settings-health nightly job row was re-asserted', async () => {
    const r = await db.query(
      `SELECT cadence FROM public.job_registry WHERE code = 'settings_health_nightly'`,
    );
    expect(r.rows.length).toBe(1);
    expect(r.rows[0].cadence).toBe('daily');
  });

  it('qa_assurance_escalate_critical is not superuser-owned', async () => {
    const r = await db.query(
      `SELECT r.rolsuper FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.oid = to_regprocedure('public.qa_assurance_escalate_critical(uuid,jsonb,text)')`,
    );
    expect(r.rows.length).toBe(1);
    expect(r.rows[0].rolsuper).toBe(false);
  });
});
