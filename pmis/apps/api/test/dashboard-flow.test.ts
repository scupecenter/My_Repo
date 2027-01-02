import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

let app: NestExpressApplication;
let db: Client;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db, true); });
afterAll(async () => { await db?.query("DELETE FROM settings WHERE key = 'dashboard.flow'"); await app?.close(); await db?.end(); });

describe('DB-M Flow real database doors', () => {
  it('limits application execution to the three routine signatures and removes PUBLIC execution', async () => {
    for (const sig of ['dash_flow(date,integer,text,text,text,boolean,text,integer)', 'flow_settings_json()', 'admin_save_flow_settings(boolean,integer,boolean,text,integer)']) {
      const r = await db.query<{ app: boolean; public_execute: boolean }>(`SELECT has_function_privilege('sham_app',$1,'EXECUTE') AS app,
        EXISTS (SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute`, [sig]);
      expect(r.rows[0]).toEqual({ app: true, public_execute: false });
    }
  });
  it('reads Flow through the real application account, with no synthetic duration samples', async () => {
    const r = await admin.api.call('get', '/dashboard/flow');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.source).toBe('dated_facts');
    expect(r.body.week_start).toBe('monday');
    expect(r.body.throughput).toHaveLength(12);
    for (const item of r.body.cycle) {
      expect(item.n).toBeGreaterThanOrEqual(0);
      expect(item.excluded).toBeGreaterThanOrEqual(0);
      if (!item.n) expect(item.median_wd).toBeNull();
    }
  });
  it('saves config through the existing version/reason/audit path and rejects stale writes', async () => {
    const cur = await admin.api.call('get', '/settings/dashboard/flow');
    expect(cur.status, JSON.stringify(cur.body)).toBe(200);
    const body = { enabled: true, weeks: 8, task_series: false, reason: 'Flow integration settings check' };
    const saved = await admin.api.call('put', '/settings/dashboard/flow').set('If-Match', `"${cur.body.version}"`).send(body);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.weeks).toBe(8);
    const stale = await admin.api.call('put', '/settings/dashboard/flow').set('If-Match', `"${saved.body.version + 100}"`).send(body);
    expect(stale.status).toBe(412);
    const audit = await db.query("SELECT reason FROM audit_log WHERE action='flow_settings_update' AND entity_id='dashboard.flow' AND reason=$1", [body.reason]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });
});
