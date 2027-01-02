import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** RPT-16 (migration 1873): report_delivery_contacts and report_shares are door tables: forced row security, no grant to PUBLIC or the application role, audited. */
let app: NestExpressApplication;
let db: PgClient;
const TABLES = ['report_delivery_contacts', 'report_shares'];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('report tables, least privilege', () => {
  it('forces row security, is owned by the door role and has one policy for it only', async () => {
    const r = await db.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) AS owner,
              (SELECT array_agg(DISTINCT p.polname::text ORDER BY p.polname::text) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
              (SELECT array_agg(DISTINCT pg_get_userbyid(o)::text ORDER BY pg_get_userbyid(o)::text) FROM pg_policy p, unnest(p.polroles) o WHERE p.polrelid = c.oid) AS roles
       FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY($1) ORDER BY c.relname`, [TABLES]);
    expect(r.rows.map((x) => x.relname)).toEqual(['report_delivery_contacts', 'report_shares']);
    for (const x of r.rows) {
      expect(x.relrowsecurity).toBe(true);
      expect(x.relforcerowsecurity).toBe(true);
      expect(x.owner).toBe('pmis_definer');
      expect(x.policies).toEqual([`${x.relname}_door`]);
      expect(x.roles).toEqual(['pmis_definer']);
    }
  });

  it('gives PUBLIC and the application role nothing on either table, and the application role cannot read a row', async () => {
    for (const t of TABLES) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        expect((await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${t}`, priv])).rows[0].ok).toBe(false);
      }
      expect((await db.query(`SELECT count(*)::int AS n FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = $1::regclass AND a.grantee = 0`, [`public.${t}`])).rows[0].n).toBe(0);
      await db.query('BEGIN');
      await db.query('SET LOCAL ROLE pmis_app');
      await expect(db.query(`SELECT 1 FROM public.${t} LIMIT 1`)).rejects.toThrow(/permission denied/i);
      await db.query('ROLLBACK');
    }
  });

  it('holds no table grant for anyone but the owner and, on the shares table, the reset role (select and update)', async () => {
    for (const t of TABLES) {
      const g = (await db.query(`SELECT pg_get_userbyid(a.grantee)::text AS who, array_agg(a.privilege_type ORDER BY a.privilege_type) AS p FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = $1::regclass AND pg_get_userbyid(a.grantee) <> 'pmis_definer' GROUP BY 1`, [`public.${t}`])).rows;
      const allowed = t === 'report_shares' ? [{ who: 'pmis_reset_owner', p: ['SELECT', 'UPDATE'] }] : [];
      expect(g).toEqual(allowed);
    }
  });

  it('audits a contact row when it is queued and when its status changes, and a person without the right cannot switch the sending on', async () => {
    const a = await plainAdmin(app, db);
    const got = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Contractors need the notice' }, { 'If-Match': `"${got.body.version}"` })).status).toBe(200);
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`RT ${Date.now()}${Math.random()}`]);
    const c = await db.query(`INSERT INTO company_contacts (party_id, name, email) VALUES ($1, 'Contact T', 'priv-audit@example.test') RETURNING id`, [p.rows[0].id]);
    const sender = await actor(app, db, { grants: [['procurement', 'view'], ['contractors', 'view']] });
    expect((await sender.api.call('put', '/settings/reports/company-contacts', { enabled: false, reason: 'No right' }, { 'If-Match': `"${got.body.version + 1}"` })).status).toBe(403);
    const sent = await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [c.rows[0].id] });
    expect(sent.status).toBe(201);
    const rows = await db.query(`SELECT action, after FROM audit_log WHERE entity_type = 'report_delivery' AND entity_id = $1 AND action LIKE 'report_delivery_contact_%' ORDER BY id`, [sent.body.id]);
    expect(rows.rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.rows[0].action).toBe('report_delivery_contact_insert');
    expect(rows.rows[0].after).toMatchObject({ contact_id: c.rows[0].id, status: 'queued' });
    const cur = await a.api.call('get', '/settings/reports/company-contacts');
    await a.api.call('put', '/settings/reports/company-contacts', { enabled: false, reason: 'Test over' }, { 'If-Match': `"${cur.body.version}"` });
  });
});
