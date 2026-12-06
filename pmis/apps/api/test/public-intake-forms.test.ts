import { createHash } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4243 (I-5): public intake forms. A form is created as an admin, submitted without an account (a second client that never
 * calls beginAs), then accepted/rejected as an admin. Accept inserts an entry-state record through the normal validation triggers.
 * Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let anon: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  anon = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); await anon.end(); });

describe('public intake forms (4243)', () => {
  it('creates a form, submits without an account, accepts into an entry record, rejects another', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const site = await makeSite(db, REGION, { prefix: 'PUB' });
      const form = (await db.query(
        `SELECT public.public_form_create('procurement', 'Supplier intake',
           '["pr_no","order_status","scope","delivery","pr_date"]'::jsonb, '["pr_no","scope","delivery"]'::jsonb,
           $1::uuid, NULL, NULL, 'intake') AS r`, [site.id])).rows[0].r;
      expect(form.token).toMatch(/^[0-9a-f]{32}$/);
      // only the SHA-256 hash of the token is stored (P-M6), never the plaintext
      const stored = (await db.query(`SELECT token_hash FROM public.public_forms WHERE id = $1::uuid`, [form.id])).rows[0];
      expect(stored.token_hash).toBe(createHash('sha256').update(form.token, 'utf8').digest('hex'));
      expect(stored.token_hash).not.toBe(form.token);
      // the switch is off by default: both public doors answer "no such form"
      await expect(anon.query(`SELECT public.public_form_json($1::text)`, [form.token])).rejects.toThrow(/./);
      await expect(anon.query(`SELECT public.public_form_submit($1::text, '{}'::jsonb)`, [form.token])).rejects.toThrow(/./);
      const on = (await db.query(`SELECT public.admin_set_public_forms_config(true, true, 20, 10, 200, 1000, 'switch on', NULL) AS r`)).rows[0].r;
      expect(on.enabled).toBe(true);
      const def = (await anon.query(`SELECT public.public_form_json($1::text) AS r`, [form.token])).rows[0].r;
      expect(def.register_key).toBe('procurement');
      expect(def.fields.map((f: any) => f.code)).toContain('pr_no');
      expect(def.site_id).toBeUndefined();
      expect(def.token).toBeUndefined();
      const big = { pr_no: 'x'.repeat(1001), scope: 'CW', delivery: 'Outsourced' };
      await expect(anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb)`, [form.token, JSON.stringify(big)])).rejects.toThrow(/./);
      const huge = { pr_no: 'PR-1', scope: 'CW', delivery: 'Outsourced', order_status: 'y'.repeat(21000) };
      await expect(anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb)`, [form.token, JSON.stringify(huge)])).rejects.toThrow(/./);
      const bad = { pr_no: 'PR-EXT1', scope: 'CW', delivery: 'Outsourced', order_status: 'Open', unknown_field: 1 };
      await expect(anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb)`, [form.token, JSON.stringify(bad)])).rejects.toThrow(/./);
      const missing = { scope: 'CW', delivery: 'Outsourced' };
      await expect(anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb)`, [form.token, JSON.stringify(missing)])).rejects.toThrow(/./);
      const good = { pr_no: 'PR-EXT1', scope: 'CW', delivery: 'Outsourced', order_status: 'Open', pr_date: '2026-01-05' };
      const sub = (await anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb) AS r`, [form.token, JSON.stringify(good)])).rows[0].r;
      expect(sub.status).toBe('pending');
      const acc = (await db.query(`SELECT public.public_form_review($1::uuid, 'accept', 'ok', 'intake review') AS r`, [sub.id])).rows[0].r;
      expect(acc.status).toBe('accepted');
      const rec = (await db.query(`SELECT state, data FROM public.register_records WHERE entity_id = $1::uuid AND is_current`, [acc.record_id])).rows[0];
      expect(rec.state).toBe('entry');
      expect(rec.data.pr_no).toBe('PR-EXT1');
      const sub2 = (await anon.query(`SELECT public.public_form_submit($1::text, $2::jsonb) AS r`, [form.token, JSON.stringify({ ...good, pr_no: 'PR-EXT2' })])).rows[0].r;
      const rej = (await db.query(`SELECT public.public_form_review($1::uuid, 'reject', 'not needed', 'intake review') AS r`, [sub2.id])).rows[0].r;
      expect(rej.status).toBe('rejected');
      await expect(db.query(`SELECT public.public_form_review($1::uuid, 'accept', 'again', 'intake review')`, [sub2.id])).rejects.toThrow(/./);
      // the lists for the Settings screen and the review screen
      const forms = (await db.query(`SELECT public.public_forms_list() AS r`)).rows[0].r;
      expect(forms.length).toBeGreaterThan(0);
      // the list never carries the link token (shown once, at creation) nor its hash
      expect(JSON.stringify(forms)).not.toContain(form.token);
      expect(JSON.stringify(forms)).not.toContain(stored.token_hash);
      expect((await db.query(`SELECT public.public_form_submissions_list('rejected', 10) AS r`)).rows[0].r.length).toBe(1);
      // switching off again closes the doors
      await db.query(`SELECT public.admin_set_public_forms_config(false, true, 20, 10, 200, 1000, 'switch off', NULL)`);
      await expect(anon.query(`SELECT public.public_form_json($1::text)`, [form.token])).rejects.toThrow(/./);
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
});
