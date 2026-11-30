import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, makeTask, plainAdmin, Site } from './wf-helpers';

/**
 * L-A8: the links program (related panel, impact, site graph, task delay, search scope / direct open / comments, link counts, link filters) must never show a
 * user a record they may not read. Each case builds a record in a region or module the caller does not have, asks for it every way the program offers, and checks
 * that neither the id, the title, the Site ID nor the number of such records is in the answer. A status of 403 or 404 both count as "not shown".
 */
const TAG = randomBytes(3).toString('hex').toUpperCase();
const NOT_SHOWN = [403, 404];
const NEEDLE = `leakneedle${TAG.toLowerCase()}`;
let app: NestExpressApplication;
let db: PgClient;
let tri: Site;
let zaw: Site;
let zawTask: string;
let admin: Awaited<ReturnType<typeof plainAdmin>>;

const SITES_TRIPOLI = { grants: [['sites', 'view']] as [string, string][], regions: [1] };
const text = (b: unknown): string => JSON.stringify(b ?? {});

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  tri = await makeSite(db, 1, { prefix: `LK${TAG}A` });
  zaw = await makeSite(db, 4, { prefix: `LK${TAG}Z` });
  zawTask = await makeTask(db, zaw, 'A1');
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO comments (task_id, region_id, author_id, body) VALUES ($1, 4, $2, $3)`, [zawTask, admin.user.id, `${NEEDLE} words of a comment`]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('related panel and impact (L-A2, L-A6)', () => {
  it('a site, task or meeting outside the caller regions or modules is not shown, and no group is sent', async () => {
    const a = await actor(app, db, SITES_TRIPOLI);
    for (const path of [`/entities/site/${zaw.id}/related`, `/entities/site/${zaw.id}/related?group=task`, `/entities/task/${zawTask}/related`]) {
      const r = await a.api.call('get', path);
      expect(NOT_SHOWN, path).toContain(r.status);
      expect(text(r.body)).not.toContain(zaw.code);
    }
    // no meetings view: the meeting kind is refused before the id is looked at
    const m = await a.api.call('get', `/entities/meeting/00000000-0000-4000-8000-000000000001/related`);
    expect(NOT_SHOWN).toContain(m.status);
  });
  it('the impact of a register record is refused without the register view', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await a.api.call('get', `/registers/issues/00000000-0000-4000-8000-000000000001/impact?direction=from&depth=3`);
    expect(NOT_SHOWN).toContain(r.status);
  });
});

describe('site graph and task delay (L-A6)', () => {
  it('a site or task of another region is not shown, and a caller with no Site Register right gets nothing', async () => {
    const a = await actor(app, db, SITES_TRIPOLI);
    for (const path of [`/registers/site-graph/${zaw.id}`, `/registers/task-delay/${zawTask}`]) {
      const r = await a.api.call('get', path);
      expect(NOT_SHOWN, path).toContain(r.status);
      expect(text(r.body)).not.toContain(zaw.code);
    }
    const none = await actor(app, db, { grants: [['issues', 'view']] });
    for (const path of [`/registers/site-graph/${tri.id}`, `/registers/task-delay/${zawTask}`]) {
      expect(NOT_SHOWN, path).toContain((await none.api.call('get', path)).status);
    }
  });
  it('the same calls work for a caller who may read the site (the block is the rights, not the route)', async () => {
    const r = await admin.api.call('get', `/registers/site-graph/${zaw.id}`);
    expect(r.status).toBe(200);
    expect((await admin.api.call('get', `/registers/task-delay/${zawTask}`)).status).toBe(200);
  });
});

describe('search (L-A3)', () => {
  it('comments of a task in another region and an exact Site ID of another region are not found', async () => {
    const a = await actor(app, db, SITES_TRIPOLI);
    const c = await a.api.call('get', `/search?q=${NEEDLE}&types=comments`);
    expect(c.status).toBe(200);
    expect(text(c.body)).not.toContain(NEEDLE);
    const d = await a.api.call('get', `/search?q=${encodeURIComponent(zaw.code)}`);
    expect(d.status).toBe(200);
    expect(d.body.direct ?? null).toBeNull();
    expect(text(d.body)).not.toContain(zaw.id);
  });
  it('a caller with the right sees both', async () => {
    const c = await admin.api.call('get', `/search?q=${NEEDLE}&types=comments`);
    expect(text(c.body)).toContain(NEEDLE);
    const d = await admin.api.call('get', `/search?q=${encodeURIComponent(zaw.code)}`);
    expect(d.body.direct).toMatchObject({ href: `/sites/${zaw.id}` });
  });
  it('a register scope is validated and a scope on a register the caller cannot read finds nothing', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', `/search?q=abc&register=Not-A-Key`)).status).toBe(422);
    const r = await a.api.call('get', `/search?q=abc&types=registers,linked&register=procurement`);
    expect(r.status).toBe(200);
    expect((r.body.groups ?? []).every((g: { items: unknown[] }) => g.items.length === 0)).toBe(true);
  });
});

describe('link counts and link filters (L-A7)', () => {
  it('the roll-up counts are refused without the register view', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await a.api.call('post', `/registers/procurement/link-counts`, { entity_ids: ['00000000-0000-4000-8000-000000000001'] });
    expect(NOT_SHOWN).toContain(r.status);
  });
  it('the link filter fields are not offered, and the list is refused, without the register view', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const f = await a.api.call('get', '/saved-views/filter-fields?screen_key=register-procurement');
    expect(text(f.body)).not.toContain('lnk_in_');
    const tree = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: 'lnk_in_all', operator: 'gt', value: 0 }] }));
    expect(NOT_SHOWN).toContain((await a.api.call('get', `/registers/procurement/records?filter=${tree}`)).status);
  });
});
