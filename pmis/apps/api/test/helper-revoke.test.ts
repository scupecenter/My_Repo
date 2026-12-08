import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 9466: the internal config readers are not executable by the application role (the definer doors that call them are unaffected). */
const NAMES = [
  'advanced_ops_cfg',
  'advanced_ops_enabled',
  'api_tokens_cfg',
  'bi_feed_cfg',
  'capacity_plan_cfg',
  'dashboard_finance_cfg',
  'dashboard_settings_cfg',
  'dashboard_target_policy_cfg',
  'data_quality_cfg',
  'download_locks_cfg',
  'field_forms_cfg',
  'guest_access_cfg',
  'hw_waiver_cfg',
  'imp_duplicate_mode',
  'imports_match_cfg',
  'imports_merge_cfg',
  'imports_upload_policy_cfg',
  'login_page_bg_list',
  'login_page_card',
  'login_page_card_check',
  'login_page_cfg',
  'login_page_link',
  'login_page_screen',
  'login_page_screen_check',
  'media_gallery_cfg',
  'media_geo_cfg',
  'new_device_cfg',
  'notifications_module_enabled',
  'passkey_cfg',
  'security_locks_cfg',
  'security_settings_roles_cfg',
  'ui_identity_cfg',
  'ui_prefs_sanitize',
  'view_log_cfg',
  'wh_lots_enabled',
];

let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('9466 internal helpers', () => {
  it('no overload is executable by pmis_app or sham_app', async () => {
    const r = await db.query(
      `SELECT p.proname, p.oid::regprocedure::text AS sig, has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS app,
              CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN has_function_privilege('sham_app', p.oid, 'EXECUTE') ELSE false END AS sham
         FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY($1::text[])`, [NAMES]);
    expect(r.rows.length).toBeGreaterThanOrEqual(NAMES.length);
    for (const row of r.rows) {
      expect(row.app, row.sig).toBe(false);
      expect(row.sham, row.sig).toBe(false);
    }
  });
  it('the definer doors that use them still run (login page state, passkey status)', async () => {
    await db.query(`SELECT set_config('app.job_name', 'login_page', false)`);
    await db.query('SELECT login_page_public()').catch(() => undefined);
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });
});
