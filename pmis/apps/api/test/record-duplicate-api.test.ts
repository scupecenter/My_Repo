import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, createRec, otherSite, recPath, team, withHolders, type Team } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Duplicate a register record (migration 0972, contract tags `registers` and `settings`): POST /registers/:key/records/:id/duplicate and the
 * `registers.duplicate` max-copies setting at GET/PUT /settings/record-duplicate. The suite puts the setting back to 10 at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let t: Team;
let outsider: Actor;
const REASON = 'Site teams copy a few records at a time';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  t = await team(app, db, 'procurement', 'procurement', 5);
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await putMax(10);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readCfg = (who: Actor) => who.api.call('get', '/settings/record-duplicate');
const putCfg = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/record-duplicate', body, tag === undefined ? {} : { 'If-Match': tag });
/** Sets the limit as the admin; 409 means it is already that value. */
async function putMax(n: number): Promise<void> {
  const r = await putCfg(admin, { max_copies: n, reason: REASON }, etag(await readCfg(admin)));
  expect([200, 409]).toContain(r.status);
}
const dup = (who: Actor, id: string, body?: unknown) => who.api.call('post', recPath('procurement', id, '/duplicate'), body);
const fresh = async (): Promise<Record<string, any>> => (await withHolders(db, t, async () => ({ status: 201, body: await createRec(t, { ...PROC, pr_no: `DUP-${Date.now()}-${Math.floor(Math.random() * 1e6)}` }) }))).body;

describe('GET and PUT /settings/record-duplicate', () => {
  it('every signed-in user reads the limit with an ETag; only an administrator can_edit', async () => {
    await putMax(10);
    const u = await readCfg(t.entry);
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ max_copies: 10, can_edit: false });
    expect(etag(u)).toMatch(/^"\d+"$/);
    const a = await readCfg(admin);
    expect(a.status).toBe(200);
    expect(a.body.can_edit).toBe(true);
  });

  it('refuses a person without the settings right, a missing or stale If-Match, and a bad body', async () => {
    const tag = etag(await readCfg(admin));
    expect((await putCfg(t.entry, { max_copies: 5, reason: REASON }, tag)).status).toBe(403);
    expect((await putCfg(admin, { max_copies: 5, reason: REASON })).status).toBe(428);
    expect((await putCfg(admin, { max_copies: 5, reason: REASON }, '"999999"')).status).toBe(412);
    expect((await putCfg(admin, { max_copies: 0, reason: REASON }, tag)).status).toBe(422);
    expect((await putCfg(admin, { max_copies: 51, reason: REASON }, tag)).status).toBe(422);
    expect((await putCfg(admin, { max_copies: 2.5, reason: REASON }, tag)).status).toBe(422);
    expect((await putCfg(admin, { max_copies: 5, reason: 'no' }, tag)).status).toBe(422);
    expect((await putCfg(admin, { max_copies: 5 }, tag)).status).toBe(422);
    expect((await putCfg(admin, { max_copies: 5, reason: REASON, extra: true }, tag)).status).toBe(422);
  });

  it('changes the limit with a reason, bumps the ETag, audits it, and refuses the value already in force', async () => {
    await putMax(10);
    const before = await readCfg(admin);
    const r = await putCfg(admin, { max_copies: 4, reason: REASON }, etag(before));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ max_copies: 4, can_edit: true });
    expect(r.body.updated_by.id).toBe(admin.user.id);
    expect(etag(r)).not.toBe(etag(before));
    expect((await readCfg(t.entry)).body.max_copies).toBe(4);
    const au = await db.query(`SELECT reason, after FROM audit_log WHERE action = 'reg_duplicate_policy_update' ORDER BY id DESC LIMIT 1`);
    expect(au.rows[0].reason).toBe(REASON);
    expect(au.rows[0].after.max_copies).toBe(4);
    const same = await putCfg(admin, { max_copies: 4, reason: REASON }, etag(r));
    expect(same.status).toBeGreaterThanOrEqual(400);
    expect(same.status).toBeLessThan(500);
    await putMax(10);
  });
});

describe('POST /registers/:key/records/:id/duplicate', () => {
  it('makes one copy by default: a new draft with the same data, the original untouched', async () => {
    await putMax(10);
    const src = await fresh();
    const r = await withHolders(db, t, () => dup(t.entry, src.id));
    expect(r.status).toBe(201);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0].id).not.toBe(src.id);
    expect(r.body.items[0].data.pr_no).toBe(src.data.pr_no);
    expect(r.body).toMatchObject({ skipped_files: [], copied_files: 0 });
    const orig = await t.entry.api.call('get', recPath('procurement', src.id));
    expect(orig.status).toBe(200);
    expect(orig.body.version).toBe(src.version);
  });

  it('makes several copies up to the limit and refuses more than the limit or the schema allows', async () => {
    await putMax(3);
    const src = await fresh();
    const ok = await withHolders(db, t, () => dup(t.entry, src.id, { copies: 3 }));
    expect(ok.status).toBe(201);
    expect(ok.body.items).toHaveLength(3);
    expect(new Set(ok.body.items.map((i: { id: string }) => i.id)).size).toBe(3);
    const over = await dup(t.entry, src.id, { copies: 4 });
    expect(over.status).toBe(422);
    expect(JSON.stringify(over.body)).toContain('too_many');
    expect((await dup(t.entry, src.id, { copies: 0 })).status).toBe(422);
    expect((await dup(t.entry, src.id, { copies: 51 })).status).toBe(422);
    expect((await dup(t.entry, src.id, { copies: 1.5 })).status).toBe(422);
    expect((await dup(t.entry, src.id, { nope: true })).status).toBe(422);
    await putMax(10);
  });

  it('copies onto another site of the region when asked, and refuses a bad site id', async () => {
    const src = await fresh();
    const other = await otherSite(db, t);
    const r = await withHolders(db, t, () => dup(t.entry, src.id, { target_site_id: other.site.id }));
    expect(r.status).toBe(201);
    expect(r.body.items[0].site_id).toBe(other.site.id);
    expect((await dup(t.entry, src.id, { target_site_id: 'not-a-uuid' })).status).toBe(422);
  });

  it('answers 404 for an unknown or malformed record id and 403 without the register right', async () => {
    const src = await fresh();
    expect((await dup(t.entry, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await dup(t.entry, 'nope')).status).toBe(404);
    expect((await dup(outsider, src.id)).status).toBe(403);
  });
});
