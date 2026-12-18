import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/** The door (9505) refuses a bare session: this reads under the signed job context, in a transaction that is rolled back. */
const qj = async <T = Record<string, unknown>>(db: PgClient, text: string, params: unknown[] = []): Promise<T[]> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { via: 'job', jobName: 'test_door' });
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.query('ROLLBACK');
  }
};


/** Migration 0930 (data intake DI-1): one normaliser and one alias table for the names that mean a site, a contractor or a person. */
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

const norm = async (t: string): Promise<string> => (await q<{ n: string }>(db, 'SELECT alias_norm($1) AS n', [t]))[0]!.n;

describe('alias_norm', () => {
  it('compares names without case, accents, Arabic letter forms, tashkeel, digit script or punctuation', async () => {
    expect(await norm('  Tripoli-Central  (Site)! ')).toBe('tripoli central site');
    expect(await norm('Café  Ünit')).toBe('cafe unit');
    expect(await norm('أَحْمَد')).toBe(await norm('احمد'));
    expect(await norm('إبراهيم')).toBe(await norm('ابراهيم'));
    expect(await norm('مدرسة')).toBe(await norm('مدرسه'));
    expect(await norm('موقع ١٢٣')).toBe('موقع 123');
    expect(await norm('، ؛ ..')).toBe('');
    expect(await norm(await norm('A.B  c'))).toBe(await norm('A.B  c'));
  });
});

describe('entity aliases on /import-aliases', () => {
  it('saves a site, a contractor and a person alias with a reason (audited), resolves them, and keeps them off for everyone without the right', async () => {
    const admin = await plainAdmin(app, db);
    const site = await makeSite(db, 3, { prefix: 'DI1' });
    const party = `Alias Contractor ${Date.now()}`;
    await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true)`, [party]);

    const written = `موقع  الأمل-${Date.now()}`;
    expect((await admin.api.call('put', '/import-aliases', { kind: 'site', alias: written, target: site.code, reason: '' })).status).toBe(422);
    expect((await admin.api.call('put', '/import-aliases', { kind: 'site', alias: written, target: 'NO-SUCH-SITE', reason: 'unknown target' })).status).toBe(422);
    const saved = await admin.api.call('put', '/import-aliases', { kind: 'site', alias: written, target: site.code, reason: 'the old name of the site' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ kind: 'site', alias: await norm(written), target: site.code, status: 'mapped', is_active: true });

    const spelled = written.replace('الأمل', 'الامل').toUpperCase();
    const hit = (await qj<{ r: { status: string; target_id: string } }>(db, `SELECT entity_alias_resolve('site', $1) AS r`, [spelled]))[0]!.r;
    expect(hit).toMatchObject({ status: 'mapped', target_id: site.id });
    expect((await qj<{ r: { status: string } }>(db, `SELECT entity_alias_resolve('contractor', $1) AS r`, [spelled]))[0]!.r.status).toBe('unknown');

    const c = await admin.api.call('put', '/import-aliases', { kind: 'contractor', alias: `${party} Co.`, target: party, reason: 'the long name' });
    expect(c.body).toMatchObject({ kind: 'contractor', target: party, target_name: party });
    const u = await admin.api.call('put', '/import-aliases', { kind: 'user', alias: 'Eng. Mina', target: admin.user.email, reason: 'short name of a person' });
    expect(u.status).toBe(200);
    const list = await admin.api.call('get', '/import-aliases?kind=site');
    expect(list.body.items.find((x: { alias: string }) => x.alias === saved.body.alias)).toMatchObject({ target: site.code });
    expect(list.body.items.every((x: { kind: string }) => x.kind === 'site')).toBe(true);

    // switched off, never deleted
    await admin.api.call('put', '/import-aliases', { kind: 'site', alias: written, target: site.code, is_active: false, reason: 'no longer used' });
    expect((await qj<{ r: { status: string } }>(db, `SELECT entity_alias_resolve('site', $1) AS r`, [written]))[0]!.r.status).toBe('unknown');
    expect(await q(db, `SELECT 1 FROM entity_aliases WHERE kind = 'site' AND alias = $1 AND NOT is_active`, [saved.body.alias])).toHaveLength(1);
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'import_alias.save' AND entity_id = $1`, [saved.body.alias])).toHaveLength(2);

    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    expect((await viewer.api.call('get', '/import-aliases?kind=site')).body.can_edit).toBe(false);
    expect((await viewer.api.call('put', '/import-aliases', { kind: 'site', alias: 'x site', target: site.code, reason: 'not mine' })).status).toBe(403);
    expect((await admin.api.call('get', '/import-aliases?kind=nonsense')).status).toBe(422);
  });
});
