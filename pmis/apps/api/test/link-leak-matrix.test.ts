import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite, type Actor } from './wf-helpers';

/**
 * L-A8: a leak matrix for the places that show "what is linked to this record" (GET /entities/{kind}/{id}/related, GET /record-links, GET /search).
 * Tests only. A caller who may not read a linked record's module or region must not get its id, title or count back, while a caller who may (the control)
 * still does, so the tests cannot pass by the route being empty. No grant, policy or link behaviour is changed here.
 */
let app: NestExpressApplication;
let db: PgClient;
const mark = `LEAKMX${randomUUID().slice(0, 6).toUpperCase()}`;
const S: { site?: string; snagSame?: string; snagOther?: string; admin?: Actor } = {};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  S.admin = { user: await makeAdmin(db), api: undefined as never, roleId: '' };
  const site = await makeSite(db, 5, { prefix: 'LK' });
  S.site = site.id;
  const site6 = await makeSite(db, 6, { prefix: 'LK' });
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'Leak matrix snag') RETURNING id`, [`LK${randomUUID().slice(0, 6).toUpperCase()}`]);
  const ins = async (region: number, title: string) =>
    (await db.query(
      `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, title, raised_by) VALUES ($1, $2, $3, 'TE', 'leak matrix ' || $4, $4, $5) RETURNING id`,
      [region === 6 ? site6.id : site.id, region, st.rows[0].id, title, S.admin!.user.id],
    )).rows[0].id as string;
  S.snagSame = await ins(5, `${mark} same region`);
  S.snagOther = await ins(6, `${mark} other region`);
});
afterAll(async () => {
  await db.end();
});

const snagGroup = (body: any) => (body.groups as any[]).find((g) => g.group === 'snag');
const text = (body: unknown) => JSON.stringify(body);

describe('related panel: no id, title or count of a record the caller may not read', () => {
  it('control: a caller with Sites and Quality in region 5 sees the region 5 snag and its count, not the region 6 one', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['sites', 'quality'], grants: [['sites', 'view'], ['quality', 'view']] });
    const r = await a.api.call('get', `/entities/site/${S.site}/related`);
    expect(r.status).toBe(200);
    const g = snagGroup(r.body);
    expect(g.count).toBe(1);
    expect(g.items.map((i: any) => i.id)).toEqual([S.snagSame]);
    expect(text(r.body)).not.toContain(S.snagOther!);
    expect(text(r.body)).not.toContain(`${mark} other region`);
  });

  it('a caller with Sites only gets no snag group, no snag id or title, and no snag count', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['sites'], grants: [['sites', 'view']] });
    const r = await a.api.call('get', `/entities/site/${S.site}/related`);
    expect(r.status).toBe(200);
    expect(snagGroup(r.body)).toBeUndefined();
    for (const s of [S.snagSame!, S.snagOther!, mark]) expect(text(r.body)).not.toContain(s);
  });

  it('a caller who cannot read the region of the record is told 404, with nothing about its links', async () => {
    const a = await actor(app, db, { level: 'view', regions: [6], modules: ['sites', 'quality'], grants: [['sites', 'view'], ['quality', 'view']] });
    const r = await a.api.call('get', `/entities/site/${S.site}/related`);
    expect(r.status).toBe(404);
    for (const s of [S.snagSame!, S.snagOther!, mark]) expect(text(r.body)).not.toContain(s);
  });

  it('a caller with no Sites module is refused outright', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['quality'], grants: [['quality', 'view']] });
    const r = await a.api.call('get', `/entities/site/${S.site}/related`);
    expect([403, 404]).toContain(r.status);
    for (const s of [S.snagSame!, S.snagOther!, mark]) expect(text(r.body)).not.toContain(s);
  });
});

describe('record-links: a link whose other end the caller may not read is not listed', () => {
  it('a caller with Sites in region 5 gets the route with no snag id or title in it', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['sites'], grants: [['sites', 'view']] });
    const r = await a.api.call('get', `/record-links?kind=site&id=${S.site}`);
    expect(r.status).toBe(200);
    for (const s of [S.snagSame!, S.snagOther!, mark]) expect(text(r.body.items)).not.toContain(s);
  });

  it('a caller who cannot read the region of the record is told 404', async () => {
    const a = await actor(app, db, { level: 'view', regions: [6], modules: ['sites'], grants: [['sites', 'view']] });
    expect((await a.api.call('get', `/record-links?kind=site&id=${S.site}`)).status).toBe(404);
  });

  it('a record that does not exist and a record that is hidden look the same', async () => {
    const a = await actor(app, db, { level: 'view', regions: [6], modules: ['sites'], grants: [['sites', 'view']] });
    const hidden = await a.api.call('get', `/record-links?kind=site&id=${S.site}`);
    const none = await a.api.call('get', `/record-links?kind=site&id=${randomUUID()}`);
    expect(hidden.status).toBe(none.status);
    expect(text(hidden.body).replace(/[0-9a-f-]{36}/g, '')).toBe(text(none.body).replace(/[0-9a-f-]{36}/g, ''));
  });
});

describe('search: a snag title is found only by a caller who may read snags in its region', () => {
  const find = async (api: Actor['api']) => {
    const r = await api.call('get', `/search?q=${mark}&types=snags`);
    expect(r.status).toBe(200);
    return r.body as { groups: { type: string; total: number; items: { id: string; title: string }[] }[] };
  };

  it('control: Quality in region 5 finds the region 5 snag only', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['quality', 'sites'], grants: [['quality', 'view'], ['sites', 'view']] });
    const b = await find(a.api);
    const ids = b.groups.flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toContain(S.snagSame);
    expect(ids).not.toContain(S.snagOther);
  });

  it('without Quality, no snag id, title or total comes back', async () => {
    const a = await actor(app, db, { level: 'view', regions: [5], modules: ['sites'], grants: [['sites', 'view']] });
    const b = await find(a.api);
    for (const s of [S.snagSame!, S.snagOther!]) expect(text(b)).not.toContain(s);
    expect(b.groups.reduce((n, g) => n + g.total, 0)).toBe(0);
  });

  it('with Quality in another region, nothing of the region 5 or 6 snags is returned beyond that region', async () => {
    const a = await actor(app, db, { level: 'view', regions: [7], modules: ['quality'], grants: [['quality', 'view']] });
    const b = await find(a.api);
    for (const s of [S.snagSame!, S.snagOther!]) expect(text(b)).not.toContain(s);
    expect(b.groups.reduce((n, g) => n + g.total, 0)).toBe(0);
  });
});
