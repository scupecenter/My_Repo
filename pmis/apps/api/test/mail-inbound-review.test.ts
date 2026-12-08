import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, adminApi, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';

/** Migration 8083: the options carried over from the review-draft design (PR 838) onto the per-register addresses (FT-15). */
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

async function pickRegister(): Promise<{ key: string; title: string; body: string }> {
  const r = await db.query(
    `SELECT f.register_key AS key, f.code FROM register_fields f
     WHERE f.field_type IN ('text', 'long_text') AND NOT f.required AND NOT f.derived
       AND NOT EXISTS (SELECT 1 FROM register_fields g WHERE g.register_key = f.register_key AND g.required)
     ORDER BY f.register_key, f.code`,
  );
  const byKey = new Map<string, string[]>();
  for (const row of r.rows as { key: string; code: string }[]) byKey.set(row.key, [...(byKey.get(row.key) ?? []), row.code]);
  for (const [key, codes] of byKey) if (codes.length >= 2) return { key, title: codes[0]!, body: codes[1]! };
  throw new Error('no register with two optional text columns and no required column');
}

async function setup(over: Record<string, unknown>) {
  const { key, title, body } = await pickRegister();
  const site = await makeSite(db, 5);
  const entry = await actor(app, db, { level: 'entry', regions: [5], modules: [key], grants: [[key, 'view'], [key, 'edit']] });
  const { api } = await adminApi(app, db);
  const localPart = `ft15r-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const created = await api.call('post', '/settings/integrations/mail-inbound', {
    register_key: key, local_part: localPart, title_column: title, body_column: body, site_id: site.id, enabled: true, reason: 'test address for email-in', ...over,
  });
  expect(created.status).toBe(200);
  const id = created.body.id as string;
  await db.query('UPDATE mail_inbound_addresses SET owner_id = $1 WHERE id = $2', [entry.user.id, id]);
  // The relay's results: by default SPF pass, DKIM pass and the sender's own domain (every address requires them); `noauth` sends none.
  const send = (m: Record<string, unknown>) => {
    const { noauth, ...rest } = m;
    const dom = typeof rest.from === 'string' ? rest.from.split('@')[1] : undefined;
    const auth = noauth ? {} : { spf: 'pass', dkim: 'pass', dkim_domain: dom };
    return new Api(app).call('post', `/mail/inbound/${localPart}`, { message_id: `m-${Math.random().toString(36).slice(2)}@test`, subject: 'Snag', text: 'Found on site.', ...auth, ...rest }, { 'x-inbound-token': created.body.token as string });
  };
  return { api, entry, key, id, localPart, send, created };
}

describe('the options are off by default', () => {
  it('a new address has require_auth and review_drafts off and still creates the record at once', async () => {
    const s = await setup({});
    expect(s.created.body).toMatchObject({ require_auth: false, review_drafts: false });
    const res = await s.send({ from: s.entry.user.email });
    expect(res.body.status).toBe('created');
  });
});

describe('whole-domain sender entries', () => {
  it('accepts a sender of an allowed domain, refuses another domain, and refuses a malformed entry', async () => {
    const s = await setup({ allowed_senders: ['@allowed.example.test', 'one@single.example.test'] });
    expect((await s.send({ from: 'anyone@allowed.example.test' })).body.status).toBe('created');
    expect((await s.send({ from: 'one@single.example.test' })).body.status).toBe('created');
    expect((await s.send({ from: 'other@single.example.test' })).body.status).toBe('rejected');
    expect((await s.send({ from: 'x@evil-allowed.example.test' })).body.status).toBe('rejected');
    expect((await s.send({ from: 'x@sub.allowed.example.test' })).body.status).toBe('rejected');
    const bad = await s.api.call('put', `/settings/integrations/mail-inbound/${s.id}`, {
      register_key: s.key, local_part: s.localPart, title_column: 'x', body_column: 'y', allowed_senders: ['@'], reason: 'bad entry',
    });
    expect(bad.status).toBe(422);
  });
});

describe('sender authentication has no off switch', () => {
  it('refuses a mail without results even when require_auth is off and the list holds exact addresses or a whole domain', async () => {
    const s = await setup({ require_auth: false });
    const from = s.entry.user.email;
    await s.api.call('put', `/settings/integrations/mail-inbound/${s.id}`, { allowed_senders: [from], reason: 'exact list' });
    expect((await s.send({ from, noauth: true })).body.status).toBe('rejected');
    await s.api.call('put', `/settings/integrations/mail-inbound/${s.id}`, { allowed_senders: [`@${from.split('@')[1]}`], reason: 'domain list' });
    expect((await s.send({ from, noauth: true })).body.status).toBe('rejected');
    expect((await s.send({ from })).body.status).toBe('created');
  });
});

describe('require SPF and DKIM pass', () => {
  it('refuses a mail whose results are missing or not both pass, keeps the results, and accepts pass and pass', async () => {
    const s = await setup({ require_auth: true });
    const from = s.entry.user.email;
    expect((await s.send({ from, noauth: true })).body.status).toBe('rejected');
    expect((await s.send({ from, spf: 'pass', dkim: 'fail' })).body.status).toBe('rejected');
    // a DKIM pass signed by some other domain, or with no signing domain, does not count
    expect((await s.send({ from, spf: 'pass', dkim: 'pass', dkim_domain: undefined })).body.status).toBe('rejected');
    expect((await s.send({ from, spf: 'pass', dkim: 'pass', dkim_domain: 'evil.example' })).body.status).toBe('rejected');
    expect((await s.send({ from, spf: 'pass', dkim: 'pass', dkim_domain: from.split('@')[1] })).body.status).toBe('created');
    const list = await s.api.call('get', `/settings/integrations/mail-inbound/${s.id}/messages`);
    const items = list.body.items as { status: string; spf: string | null; dkim: string | null; error: string | null }[];
    expect(items.some((m) => m.status === 'rejected' && m.spf === 'pass' && m.dkim === 'fail')).toBe(true);
    expect(items.find((m) => m.status === 'rejected')?.error).toMatch(/authentication/i);
  });
});

describe('review drafts', () => {
  it('holds an accepted mail as a pending draft; discard and convert are final, noted and audited', async () => {
    const s = await setup({ review_drafts: true });
    const from = s.entry.user.email;
    const a = await s.send({ from, subject: 'Draft one', text: 'First body' });
    expect(a.body).toMatchObject({ status: 'draft', record_id: null });
    const b = await s.send({ from, subject: 'Draft two', text: 'Second body' });
    expect(b.body.status).toBe('draft');
    expect((await s.send({ from: 'stranger@example.test' })).body.status).toBe('rejected');
    const before = await s.entry.api.call('get', `/registers/${s.key}/records`);
    expect(JSON.stringify(before.body)).not.toContain('Draft one');

    const pending = await s.api.call('get', '/settings/integrations/mail-inbound/drafts?status=pending');
    expect(pending.status).toBe(200);
    const mine = (pending.body.items as { id: string; subject: string; body: string; address_id: string }[]).filter((d) => d.address_id === s.id);
    expect(mine.map((d) => d.subject).sort()).toEqual(['Draft one', 'Draft two']);

    const one = mine.find((d) => d.subject === 'Draft one')!;
    const two = mine.find((d) => d.subject === 'Draft two')!;
    expect((await s.api.call('post', `/settings/integrations/mail-inbound/drafts/${one.id}/review`, { action: 'discarded', note: 'x' })).status).toBe(422);
    const disc = await s.api.call('post', `/settings/integrations/mail-inbound/drafts/${one.id}/review`, { action: 'discarded', note: 'Not a site issue' });
    expect(disc.status).toBe(200);
    expect(disc.body.status).toBe('discarded');
    expect((await s.api.call('post', `/settings/integrations/mail-inbound/drafts/${one.id}/review`, { action: 'discarded', note: 'Again' })).status).toBe(409);

    const conv = await s.api.call('post', `/settings/integrations/mail-inbound/drafts/${two.id}/review`, { action: 'converted', note: 'Real issue' });
    expect(conv.status).toBe(200);
    expect(typeof conv.body.record_id).toBe('string');
    const rec = await s.entry.api.call('get', `/registers/${s.key}/records/${conv.body.record_id}`);
    expect(rec.status).toBe(200);
    expect(JSON.stringify(rec.body)).toContain('Draft two');

    const done = await s.api.call('get', '/settings/integrations/mail-inbound/drafts?status=converted');
    expect((done.body.items as { id: string; status: string }[]).some((d) => d.id === two.id && d.status === 'converted')).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'mail_inbound_draft_review' AND entity_id = ANY($1::text[])`, [[one.id, two.id]]);
    expect(audit.rows[0].n).toBe(2);
    expect(await s.api.call('get', '/settings/integrations/mail-inbound/drafts?status=bogus')).toMatchObject({ status: 422 });
  });

  it('is for a System Admin only', async () => {
    const s = await setup({ review_drafts: true });
    expect((await new Api(app).call('get', '/settings/integrations/mail-inbound/drafts')).status).toBe(401);
    expect((await s.entry.api.call('get', '/settings/integrations/mail-inbound/drafts')).status).toBe(403);
    const d = await s.send({ from: s.entry.user.email });
    expect(d.body.status).toBe('draft');
    const id = ((await s.api.call('get', '/settings/integrations/mail-inbound/drafts?status=pending')).body.items as { id: string; address_id: string }[]).find((x) => x.address_id === s.id)!.id;
    expect((await s.entry.api.call('post', `/settings/integrations/mail-inbound/drafts/${id}/review`, { action: 'discarded', note: 'Nope nope' })).status).toBe(403);
  });
});
