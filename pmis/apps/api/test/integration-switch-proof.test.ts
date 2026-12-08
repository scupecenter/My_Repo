import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** integration_switch_allowed (8030): a plain app session is refused; the signed integration_gate job context reads the switch, ON and OFF. */
describe('integration switch read proof (8030)', () => {
  let sup: Client;
  let app: Client;
  const setSwitches = async (v: string): Promise<void> => {
    await sup.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE settings SET value = '${v}'::jsonb WHERE key = 'integrations.switches'; COMMIT;`);
  };
  let before: string;

  beforeAll(async () => {
    sup = await superDb();
    app = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await app.connect();
    before = JSON.stringify((await sup.query(`SELECT value FROM settings WHERE key = 'integrations.switches'`)).rows[0].value);
  });
  afterAll(async () => {
    await setSwitches(before);
    await app.end();
    await sup.end();
  });

  it('refuses a session with no signed-in actor and no signed job', async () => {
    await expect(app.query(`SELECT integration_switch_allowed('smtp')`)).rejects.toThrow(/context required/);
  });

  it('refuses a signed job with another name', async () => {
    await app.query('BEGIN');
    await beginAs(app, null, { via: 'job', jobName: 'mail_send' });
    await expect(app.query(`SELECT integration_switch_allowed('smtp')`)).rejects.toThrow(/context required/);
    await app.query('ROLLBACK');
  });

  it('answers true for a switch that is ON and false for one that is OFF under the integration_gate context', async () => {
    await setSwitches('{"smtp": true, "web_push": false, "jobs": true}');
    await app.query('BEGIN');
    await beginAs(app, null, { via: 'job', jobName: 'integration_gate' });
    const r = await app.query(`SELECT integration_switch_allowed('smtp') AS smtp, integration_switch_allowed('web_push') AS push, integration_switch_allowed('jobs') AS jobs, integration_switch_allowed('other') AS other`);
    await app.query('ROLLBACK');
    expect(r.rows[0]).toEqual({ smtp: true, push: false, jobs: true, other: false });
  });
});
