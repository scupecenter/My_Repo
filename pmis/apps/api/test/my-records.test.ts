import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, createRec, post, team, withHolders, type Team } from './reg-helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';

/**
 * FT-26 (contract 0.15.4270): the cross-register "my records" queue (GET /me/records) — one auto-organised view of everything assigned to /
 * awaiting the current user across ALL registers, mirroring My Work. Three buckets, disjoint by priority: assigned (a user column of the
 * record holds the caller, or the record is pinned to the caller), awaiting (the caller submitted it last and it now sits at a later level),
 * created (the caller's own open records). No bucket = assigned + awaiting.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 6;
const U = randomBytes(3).toString('hex');
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

/** A team of a register without a site (global rows): L1 and L2 on the global cells (field-types.test.ts). */
async function globalCell(key: string, level: number, userId: string): Promise<void> {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`, [key, level]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, userId]);
}
async function meetingsTeam(): Promise<Team> {
  const entry = await actor(app, db, { level: 'entry', grants: G('meetings', 'view', 'create', 'edit'), regions: [R], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G('meetings', 'view', 'approve'), regions: [R], modules: null });
  await globalCell('meetings', 1, entry.user.id);
  await globalCell('meetings', 3, approve.user.id);
  return { entry, review: approve, approve, site: undefined as never, region: R, key: 'meetings' };
}

const queue = (a: Actor, query = '') => a.api.call('get', `/me/records${query}`);
const ids = (b: { body: { items: { id: string }[] } }) => b.body.items.map((x) => x.id);

describe('FT-26: GET /me/records — the cross-register personal queue', () => {
  it('buckets one record each way: created, assigned (claim), awaiting (submit); a stranger sees nothing', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const created = await createRec(t, { ...PROC, pr_no: `PR-${U}-1` });
    const pinned = await createRec(t, { ...PROC, pr_no: `PR-${U}-2` });
    const submitted = await createRec(t, { ...PROC, pr_no: `PR-${U}-3` });
    await withHolders(db, t, async () => {
      const c = await post(t.entry.api, 'procurement', pinned.id, 'claim', pinned.version);
      expect(c.status).toBe(200);
      const s = await post(t.entry.api, 'procurement', submitted.id, 'submit', submitted.version);
      expect(s.status).toBe(200);
      expect(s.body.state).toBe('in_approval');
      return s;
    });
    const all = await queue(t.entry);
    expect(all.status).toBe(200);
    expect(all.body.counts).toMatchObject({ total: 2, filtered: 2 });
    expect(ids(all)).toEqual(expect.arrayContaining([pinned.id, submitted.id]));
    expect(ids(all)).not.toContain(created.id);
    expect(all.body.items.find((x: { id: string }) => x.id === pinned.id)).toMatchObject({ queue_bucket: 'assigned', register_key: 'procurement' });
    expect(all.body.items.find((x: { id: string }) => x.id === submitted.id)).toMatchObject({ queue_bucket: 'awaiting' });
    const asg = await queue(t.entry, '?bucket=assigned');
    expect(ids(asg)).toEqual([pinned.id]);
    const awt = await queue(t.entry, '?bucket=awaiting');
    expect(ids(awt)).toEqual([submitted.id]);
    const crt = await queue(t.entry, '?bucket=created');
    expect(ids(crt)).toEqual([created.id]);
    const q = await queue(t.entry, `?bucket=created&q=PR-${U}-1`);
    expect(ids(q)).toEqual([created.id]);
    const bad = await queue(t.entry, '?bucket=late');
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0]).toMatchObject({ path: '/bucket', code: 'invalid' });
    const stranger = await actor(app, db, { level: 'entry', grants: G('procurement', 'view'), regions: [R], modules: null });
    const none = await queue(stranger);
    expect(none.status).toBe(200);
    expect(none.body.items).toEqual([]);
    expect(none.body.counts).toMatchObject({ total: 0, filtered: 0 });
  });

  it('a user column holding the caller puts the record in assigned (meetings organiser)', async () => {
    const t = await meetingsTeam();
    const site = await makeSite(db, R, { prefix: 'P6M' });
    const other = await actor(app, db, { level: 'entry', grants: G('meetings', 'view'), regions: [R], modules: null });
    const res = await t.entry.api.call('post', '/registers/meetings/records', {
      data: { meeting_date: '2026-01-08', title: `M6 ${U}`, meeting_type: 'Weekly progress', organiser: other.user.id, linked_site_ids: [site.code] },
    });
    expect(res.status).toBe(201);
    const mine = await queue(other, '?bucket=assigned');
    expect(mine.status).toBe(200);
    expect(ids(mine)).toContain(res.body.id);
    expect(mine.body.items.find((x: { id: string }) => x.id === res.body.id)).toMatchObject({ queue_bucket: 'assigned', register_key: 'meetings' });
    const creator = await queue(t.entry, '?bucket=created');
    expect(ids(creator)).toContain(res.body.id);
  });
});
