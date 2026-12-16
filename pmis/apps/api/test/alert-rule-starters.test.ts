import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 9415: one OFF starter rule for every alert-rule kind (AUTO-3070-GAPS G1). The starters ship disabled, carry
 * English and Arabic templates, are written as the internal System actor, and are normal alert rules afterwards: an admin
 * switches one on, edits or deletes it in Settings and the change is kept (the seed insert is ON CONFLICT DO NOTHING).
 */
const KINDS = [
  'advance_unsettled', 'company_doc_expiry', 'contractor_rejection_spike', 'date_approaching', 'dlp_ending',
  'invoice_due_soon', 'kpi_threshold', 'link_conflict', 'link_empty', 'link_orphans', 'record_idle',
  'region_progress_drop', 'result_failed', 'sla_breach', 'stock_below_reorder', 'stuck_site', 'weekly_status_missing', 'wiki_verification_due',
];
let db: PgClient;

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('9415 alert-rule starters', () => {
  it('seeds exactly one starter per kind, all OFF, all as the System actor', async () => {
    const { rows } = await db.query(
      `SELECT r.code, r.kind, r.enabled, r.created_by = public.system_user_id() AS as_system,
              (SELECT count(*) FROM public.alert_rules x WHERE x.kind = r.kind AND x.code LIKE 'starter-%') AS per_kind
         FROM public.alert_rules r WHERE r.code LIKE 'starter-%' ORDER BY r.kind`,
    );
    expect(rows.map((r) => r.kind)).toEqual(KINDS);
    for (const r of rows) {
      expect(r.enabled).toBe(false);
      expect(r.as_system).toBe(true);
      expect(Number(r.per_kind)).toBe(1);
    }
  });

  it('every starter passes the closed params and audience validation', async () => {
    const { rows } = await db.query(
      `SELECT r.code, public.alert_rule_params_errs(r.kind, r.params) AS param_errs,
              CASE WHEN jsonb_typeof(r.audience) = 'object'
                    AND (r.audience ->> 'type' = 'system_admin'
                         OR (r.audience ->> 'type' = 'module' AND r.audience ->> 'module' ~ '^[a-z0-9_]{1,60}$'))
                   THEN '[]'::jsonb ELSE '["audience"]'::jsonb END AS audience_errs
         FROM public.alert_rules r WHERE r.code LIKE 'starter-%'`,
    );
    expect(rows.length).toBe(KINDS.length);
    for (const r of rows) {
      expect(r.param_errs, r.code).toEqual([]);
      expect(r.audience_errs, r.code).toEqual([]);
    }
  });

  it('a repeated seed run never touches an edited rule', async () => {
    const orig = await db.query(`SELECT enabled, title_en FROM public.alert_rules WHERE code = 'starter-weekly-status'`);
    expect(orig.rows.length).toBe(1);
    await db.query(`UPDATE public.alert_rules SET enabled = true, title_en = 'changed by an admin' WHERE code = 'starter-weekly-status'`);
    await db.query(
      `INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by)
       VALUES ('starter-weekly-status', 'weekly_status_missing', '{}', '{"type":"system_admin"}',
               'Weekly status missing: {{region}}', 'التحديث الأسبوعي غير مسلّم: {{region}}',
               'No weekly status update for {{region}} for the week of {{week}}.',
               'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.',
               '/status-updates', false, public.system_user_id(), public.system_user_id())
       ON CONFLICT (code) DO NOTHING`,
    );
    const after = await db.query(`SELECT enabled, title_en FROM public.alert_rules WHERE code = 'starter-weekly-status'`);
    expect(after.rows[0].enabled).toBe(true);
    expect(after.rows[0].title_en).toBe('changed by an admin');
    await db.query(`UPDATE public.alert_rules SET enabled = $1, title_en = $2 WHERE code = 'starter-weekly-status'`,
      [orig.rows[0].enabled, orig.rows[0].title_en]);
  });
});
