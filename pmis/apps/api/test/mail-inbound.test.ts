import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, adminApi, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';

/** Contract 0.15.4267 (migration 4267): email-in — a forwarded mail creates a register record. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

/** A register with no required column and two optional text columns to file the mail into. */
async function pickRegister(): Promise<{ key: string; title: string; body: string }> {
  const r = await db.query(
    `SELECT f.register_key AS key, f.code FROM register_fields f
     WHERE f.field_type IN ('text', 'long_text') AND NOT f.required AND NOT f.derived
       AND NOT EXISTS (SELECT 1 FROM register_fields g WHERE g.register_key = f.register_key AND g.required)
     ORDER BY f.register_key, f.code`,
  );
  const byKey = new Map<string, string[]>();
  for (const row of r.rows as { key: string; code: string }[]) {
    const list = byKey.get(row.key) ?? [];
    list.push(row.code);
    byKey.set(row.key, list);
  }
  for (const [key, codes] of byKey) if (codes.length >= 2) return { key, title: codes[0]!, body: codes[1]! };
  throw new Error('no register with two optional text columns and no required column');
}

describe('mail inbound addresses', () => {
  it('needs a System Admin to list and rejects an unknown register', async () => {
    expect((await new Api(app).raw('get', '/settings/integrations/mail-inbound')).status).toBe(401);
    const { api } = await adminApi(app, db);
    const bad = await api.call('post', '/settings/integrations/mail-inbound', {
      register_key: 'no_such_register', local_part: 'ft15-test', title_column: 'title', body_column: 'body', reason: 'test address',
    });
    expect(bad.status).toBe(422);
    const badPart = await api.call('post', '/settings/integrations/mail-inbound', {
      register_key: 'issues', local_part: 'Bad Part!', title_column: 'title', body_column: 'body', reason: 'test address',
    });
    expect(badPart.status).toBe(422);
  });

  it('creates a record from a mail, dedupes the Message-ID, and rejects a stranger', async () => {
    const { key, title, body } = await pickRegister();
    const site = await makeSite(db, 5);
    const entry = await actor(app, db, { level: 'entry', regions: [5], modules: [key], grants: [[key, 'view'], [key, 'create'], [key, 'edit']] });
    const { api } = await adminApi(app, db);
    const localPart = `ft15-${process.pid}-${Date.now().toString(36)}`;
    const created = await api.call('post', '/settings/integrations/mail-inbound', {
      register_key: key, local_part: localPart, title_column: title, body_column: body, site_id: site.id,
      enabled: true, reason: 'test address for email-in',
    });
    expect(created.status).toBe(200);
    const addressId = created.body.id as string;
    const token = created.body.token as string;
    expect(typeof token).toBe('string');
    expect(created.body).not.toHaveProperty('secret_enc');
    expect(created.body).not.toHaveProperty('token_hash');
    // only the SHA-256 of the token is stored, never the token
    const stored = await db.query('SELECT token_hash FROM mail_inbound_addresses WHERE id = $1', [addressId]);
    expect(stored.rows[0].token_hash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'));
    // the record is created as the address owner, who must hold create on the register (reg_save_record refuses a create without it)
    await db.query('UPDATE mail_inbound_addresses SET owner_id = $1 WHERE id = $2', [entry.user.id, addressId]);
    // Q56: the owner must also be an entry holder of the register's Matrix row for the site's region.
    await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = 1 AND region_id = $2', [key, 5]);
    const cell = await db.query(
      `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
       VALUES ($1, 1, 'any_one'::"MatrixRule", $2, false, now()) RETURNING id`,
      [key, 5]);
    await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`,
      [cell.rows[0].id, entry.user.id]);

    // Without a sender list the relay's authentication results are always required (SEC-PL-3443 audit): the mail carries SPF pass, DKIM pass and the sender's own signing domain.
    const authOk = { spf: 'pass', dkim: 'pass', dkim_domain: entry.user.email.split('@')[1] };
    const mail = { message_id: `ft15-${process.pid}@test`, from: entry.user.email, subject: 'FT-15 test snag', text: 'Found on site.', ...authOk };
    const anon = new Api(app);
    expect((await anon.call('post', `/mail/inbound/${localPart}`, mail)).status).toBe(401);
    expect((await anon.call('post', `/mail/inbound/${localPart}`, mail, { 'x-inbound-token': 'wrong' })).status).toBe(401);
    const res = await anon.call('post', `/mail/inbound/${localPart}`, mail, { 'x-inbound-token': token });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('created');
    const recordId = res.body.record_id as string;
    expect(typeof recordId).toBe('string');
    const rec = await entry.api.call('get', `/registers/${key}/records/${recordId}`);
    expect(rec.status).toBe(200);
    expect(JSON.stringify(rec.body)).toContain('FT-15 test snag');

    // the same Message-ID twice creates nothing again
    const again = await anon.call('post', `/mail/inbound/${localPart}`, mail, { 'x-inbound-token': token });
    expect(again.status).toBe(200);
    expect(again.body.status).toBe('duplicate');

    // a stranger is rejected and creates no record
    const stranger = await anon.call('post', `/mail/inbound/${localPart}`,
      { message_id: `ft15-stranger-${process.pid}@test`, from: 'stranger@example.test', subject: 'Nope', text: 'x' },
      { 'x-inbound-token': token });
    expect(stranger.status).toBe(200);
    expect(stranger.body.status).toBe('rejected');

    // a mail from an active user's address without authentication results (a spoofed From) creates nothing
    const spoof = await anon.call('post', `/mail/inbound/${localPart}`,
      { message_id: `ft15-spoof-${process.pid}@test`, from: entry.user.email, subject: 'Spoofed', text: 'x' },
      { 'x-inbound-token': token });
    expect(spoof.status).toBe(200);
    expect(spoof.body.status).toBe('rejected');
    expect(spoof.body.record_id).toBeNull();

    // an owner who is no longer active files nothing, even with a good token and an allowed sender
    await db.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [entry.user.id]);
    const inactive = await anon.call('post', `/mail/inbound/${localPart}`,
      { message_id: `ft15-inactive-${process.pid}@test`, from: entry.user.email, subject: 'Owner gone', text: 'x', ...authOk },
      { 'x-inbound-token': token });
    expect(inactive.status).toBe(200);
    expect(inactive.body.status).toBe('rejected');
    expect(inactive.body.record_id).toBeNull();
    await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [entry.user.id]);

    // the messages list shows the mail and its outcome
    const list = await api.call('get', `/settings/integrations/mail-inbound/${addressId}/messages`);
    expect(list.status).toBe(200);
    expect((list.body.items as unknown[]).length).toBeGreaterThanOrEqual(2);
  });
});
