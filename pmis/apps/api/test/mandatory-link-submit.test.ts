import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { Team, createRec, patch, post, team } from './reg-helpers';

/** Migration 5121: a register link can be made mandatory before submit (spec mandatory-link-before-submit). The link used here points a Lessons Learned record to another one. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;
let field: string;
type L = { from_register: string; field: string; to_register: string; enabled?: boolean; required_before_submit?: boolean };

const OK = { lesson_date: '2026-11-20', title: 'Mandatory link test', category: 'Safety', lesson: 'Check the link first' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'lessons_learned', 'lessons_learned', 7);
  const f = await db.query(`SELECT code FROM register_fields f WHERE register_key = 'lessons_learned' AND field_type = 'text' AND NOT derived AND NOT required AND code <> ALL ($1) AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = f.register_key AND l.field_code = f.code) ORDER BY sort_order DESC LIMIT 1`, [Object.keys(OK)]);
  field = f.rows[0].code as string;
});
afterAll(async () => {
  await db.end();
});

describe('mandatory link before submit', () => {
  it('changes nothing while the option is off (the default), and the option needs the admin settings right', async () => {
    const off = await db.query(`SELECT count(*)::int AS n FROM register_links WHERE required_before_submit`);
    expect(off.rows[0].n).toBe(0);
    const rec = await createRec(t, OK);
    expect((await post(t.entry.api, 'lessons_learned', rec.id, 'submit', rec.version)).status).toBe(200);
    expect((await t.entry.api.call('get', `/settings/register-links/required-preview?from_register=lessons_learned&field=${field}`)).status).toBe(403);
  });

  it('blocks the submit of an empty or dangling link, lets a real link through, keeps drafts, audits the switch', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const get = async () => (await admin.call('get', '/settings/register-links')).body as { links: L[]; version: number };
    const before = await get();
    const put = await admin.call('put', '/settings/register-links', { links: [...before.links, { from_register: 'lessons_learned', field, to_register: 'lessons_learned', required_before_submit: true }], reason: 'make the test link mandatory' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    try {
      expect((put.body.links as L[]).find((l) => l.field === field && l.from_register === 'lessons_learned')?.required_before_submit).toBe(true);
      const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_links_update' AND reason = 'make the test link mandatory'`);
      expect(audit.rows[0].n).toBe(1);
      const draft = await createRec(t, OK);                                         // a draft saves with the link empty
      const empty = await post(t.entry.api, 'lessons_learned', draft.id, 'submit', draft.version);
      expect(empty.status).toBe(422);
      expect(JSON.stringify(empty.body)).toContain('link_required');
      expect(JSON.stringify(empty.body)).toContain(`/data/${field}`);
      const dangling = await patch(t.entry.api, 'lessons_learned', draft.id, draft.version, { data: { [field]: randomUUID() } });
      expect(dangling.status).toBe(200);
      const still = await post(t.entry.api, 'lessons_learned', draft.id, 'submit', dangling.body.version);
      expect(still.status).toBe(422);
      expect(JSON.stringify(still.body)).toContain('link_required');
      const target = await createRec(t, OK);
      const ent = await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [target.id]);
      const linked = await patch(t.entry.api, 'lessons_learned', draft.id, dangling.body.version, { data: { [field]: ent.rows[0].entity_id } });
      expect(linked.status).toBe(200);
      const sent = await post(t.entry.api, 'lessons_learned', draft.id, 'submit', linked.body.version);
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      const prev = await admin.call('get', `/settings/register-links/required-preview?from_register=lessons_learned&field=${field}`);
      expect(prev.status).toBe(200);
      expect(typeof prev.body.would_block).toBe('number');
    } finally {
      const now = await get();
      const off = await admin.call('put', '/settings/register-links', { links: now.links.map((l) => (l.from_register === 'lessons_learned' && l.field === field ? { ...l, required_before_submit: false, enabled: false } : l)), reason: 'switch the test link off' });
      expect(off.status).toBe(200);
    }
    const free = await createRec(t, OK);
    expect((await post(t.entry.api, 'lessons_learned', free.id, 'submit', free.version)).status).toBe(200);
  });
});
