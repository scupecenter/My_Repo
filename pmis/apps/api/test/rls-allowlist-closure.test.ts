import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Master item 246 (migration 999994_rls_allowlist_closure): the 74 tables that
 * were exempt from row-level security in tools/rls-allowlist.txt are now
 * ENABLE+FORCE with per-class scoped policies, and the allowlist is empty.
 * 39 of the 74 were readable by the app role through the blanket grant in
 * db/sql/app_grants.sql, including 15 classified definer-only (passkeys,
 * outbound destinations, guest accounts and kin). Reads below run as sham_app
 * so the policies and grants, not the superuser, decide.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const DEFINER_ONLY = [
  'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain',
  'log_chain_heads', 'log_integrity_runs', 'mail_outbox', 'security_alerts',
  'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments',
  'contractor_alerts_sent', 'local_credentials', 'auth_pending', 'user_totp',
  'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge',
  'auth_device_pass', 'auth_known_device', 'auth_passkey', 'auth_passkey_challenge',
  'email_change_requests', 'phone_change_requests', 'guest_accounts',
  'staff_registry', 'staff_registry_visibility_entries',
  'staff_registry_visibility_fields', 'staff_registry_visibility_state',
  'ui_assets', 'team_scope_checks', 'register_links', 'stored_object_meta',
  'outbound_destinations', 'outbound_deliveries', 'data_reset_marker',
  'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive',
  'company_score_config', 'company_score_adjustments', 'register_table_links',
  'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources',
  'inbound_keys', 'inbound_requests', 'job_runs',
];
const REFERENCE = [
  'departments', 'master_columns', 'template_parts', 'template_task_fields',
  'template_task_rules', 'nav_item_catalogue', 'external_team_specializations',
  'external_party_type_map', 'contractor_rules', 'team_specializations',
  'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta',
  'team_scope_match_scopes', 'dlp_versions',
];
const SENSITIVE = [
  'audit_log', 'system_log', 'user_sessions', 'external_party_contracts',
  'document_site_overrides',
];
const LOCKS = [
  'register_record_locks', 'register_column_locks', 'entity_locks', 'entity_column_locks',
];
const ALL_74 = [...DEFINER_ONLY, ...REFERENCE, ...SENSITIVE, ...LOCKS];

describe('RLS allowlist closure (999994)', () => {
  it('all 74 former exemptions are enabled+forced with a named-role, non-true SELECT policy', async () => {
    expect(ALL_74).toHaveLength(74);
    const rows = (await db.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (SELECT count(*)::int FROM pg_policy p
                WHERE p.polrelid = c.oid AND p.polcmd = 'r') AS select_policies,
              (SELECT count(*)::int FROM pg_policy p
                WHERE p.polrelid = c.oid
                  AND (p.polroles = '{0}'
                       OR (p.polcmd = 'r' AND pg_get_expr(p.polqual, p.polrelid) = 'true'))) AS bad_policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [ALL_74],
    )).rows;
    expect(rows.map((r) => r.relname).sort()).toEqual([...ALL_74].sort());
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.select_policies, r.relname).toBeGreaterThan(0);
      expect(r.bad_policies, r.relname).toBe(0);
    }
  });

  it('the definer-only 50 hold no app-role privilege; reference and lock tables are SELECT-only', async () => {
    const rows = (await db.query(
      `SELECT c.relname,
              has_table_privilege('sham_app', c.oid, 'SELECT') AS can_select,
              has_table_privilege('sham_app', c.oid, 'INSERT')
                OR has_table_privilege('sham_app', c.oid, 'UPDATE')
                OR has_table_privilege('sham_app', c.oid, 'DELETE') AS can_write
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [ALL_74],
    )).rows;
    const byName = new Map<string, { can_select: boolean; can_write: boolean }>(rows.map((r) => [r.relname, r]));
    for (const t of DEFINER_ONLY) {
      expect(byName.get(t)?.can_select, t).toBe(false);
      expect(byName.get(t)?.can_write, t).toBe(false);
    }
    for (const t of [...REFERENCE, ...LOCKS]) {
      expect(byName.get(t)?.can_select, t).toBe(true);
      expect(byName.get(t)?.can_write, t).toBe(false);
    }
  });

  it('no verified context reads nothing; an actor reads reference rows but no passkeys, sessions of others, or system log', async () => {
    const actor = await makeUser(db, { status: 'active' });
    const admin = await makeAdmin(db);
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE sham_app');
      await beginAs(db, null);
      for (const t of ['departments', 'nav_item_catalogue', 'audit_log', 'system_log', 'register_record_locks']) {
        const n = Number((await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
        expect(n, `${t} without actor`).toBe(0);
      }
      await beginAs(db, actor.id);
      // Reference and lock reads keep working for a verified actor.
      await db.query('SELECT count(*)::int AS n FROM departments');
      await db.query('SELECT count(*)::int AS n FROM register_record_locks');
      // Definer-only tables refuse outright: the grant is gone, not filtered.
      await db.query('SAVEPOINT passkey_read');
      await expect(db.query('SELECT count(*)::int AS n FROM auth_passkey')).rejects.toBeTruthy();
      await db.query('ROLLBACK TO SAVEPOINT passkey_read');
      await db.query('SAVEPOINT outbound_read');
      await expect(db.query('SELECT count(*)::int AS n FROM outbound_destinations')).rejects.toBeTruthy();
      await db.query('ROLLBACK TO SAVEPOINT outbound_read');
      // Sessions are own/admin only; the system log needs the ops right.
      const otherSessions = Number((await db.query(
        'SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1', [admin.id],
      )).rows[0].n);
      expect(otherSessions).toBe(0);
      const sysLog = Number((await db.query('SELECT count(*)::int AS n FROM system_log')).rows[0].n);
      expect(sysLog).toBe(0);
      // The insights door is fail-closed without the sites-view right the
      // service gates on (this actor holds no grants): no task state history
      // leaks around the audit_log scope, and no error breaks the report.
      const doorRows = Number((await db.query(
        "SELECT count(*)::int AS n FROM public.insights_task_state_audit(ARRAY['00000000-0000-0000-0000-000000000000'])",
      )).rows[0].n);
      expect(doorRows).toBe(0);
      // Reference writes stay closed for the app role.
      await db.query('SAVEPOINT ref_write');
      await expect(db.query('UPDATE departments SET name_en = name_en')).rejects.toBeTruthy();
      await db.query('ROLLBACK TO SAVEPOINT ref_write');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
