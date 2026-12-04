import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 0931 (data intake DI-2): the match engine, its thresholds in Settings > Imports and the test door. */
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

interface Cand { target_id: string; code: string; label: string; score: number; reason: string }
interface Res { value: string; normalised: string; candidates: Cand[]; decision: string }
const match = async (kind: string, v: string): Promise<Res> => (await q<{ r: Res }>(db, 'SELECT data_match($1, $2, 5) AS r', [kind, v]))[0]!.r;

describe('data_match', () => {
  it('scores a code, an alias, the same name and a similar name, and labels the answer', async () => {
    const tag = Date.now().toString(36).toUpperCase();
    const site = await makeSite(db, 3, { prefix: 'DM' });
    await db.query('UPDATE sites SET name = $2, name_ar = $3 WHERE id = $1', [site.id, `Harbour Gate ${tag}`, `بوابة الميناء ${tag}`]);

    const byCode = await match('site', site.code.toLowerCase());
    expect(byCode.candidates[0]).toMatchObject({ target_id: site.id, score: 100, reason: 'code' });
    expect(byCode.decision).toBe('match');

    const byName = await match('site', `  harbour-gate  ${tag} `);
    expect(byName.candidates[0]).toMatchObject({ target_id: site.id, score: 95, reason: 'name' });
    expect(byName.decision).toBe('match');
    expect((await match('site', `بوابه الميناء ${tag}`)).candidates[0]).toMatchObject({ target_id: site.id, score: 95 });

    const similar = await match('site', `Harbor Gate ${tag}`);
    expect(similar.candidates[0]).toMatchObject({ target_id: site.id, reason: 'similar' });
    expect(similar.candidates[0]!.score).toBeLessThan(91);

    const admin = await plainAdmin(app, db);
    await admin.api.call('put', '/import-aliases', { kind: 'site', alias: `HG ${tag}`, target: site.code, reason: 'short name' });
    expect((await match('site', `hg ${tag}`)).candidates[0]).toMatchObject({ target_id: site.id, score: 98, reason: 'alias' });

    const none = await match('site', `zzzz qqqq ${tag}`);
    expect(none.decision).toBe('none');
    expect((await match('site', '   ')).decision).toBe('none');
  });

  it('matches contractors and people, and refuses an unknown kind', async () => {
    const name = `Matchco ${Date.now()}`;
    await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true)`, [name]);
    expect((await match('contractor', name.toUpperCase())).candidates[0]).toMatchObject({ label: name, score: 95, reason: 'name' });
    const admin = await plainAdmin(app, db);
    expect((await match('user', admin.user.email.toUpperCase())).candidates[0]).toMatchObject({ target_id: admin.user.id, score: 100, reason: 'code' });
    await expect(match('region', 'x')).rejects.toThrow();
  });

  it('does not call a close pair a match: the lead over the second candidate must reach the gap', async () => {
    const tag = Date.now().toString(36).toUpperCase();
    const a = await makeSite(db, 3, { prefix: 'DG' });
    const b = await makeSite(db, 3, { prefix: 'DG' });
    await db.query('UPDATE sites SET name = $2 WHERE id = $1', [a.id, `Twin Tower ${tag}`]);
    await db.query('UPDATE sites SET name = $2 WHERE id = $1', [b.id, `Twin  Tower ${tag}.`]);
    const r = await match('site', `twin tower ${tag}`);
    expect(r.candidates.filter((c) => c.score === 95)).toHaveLength(2);
    expect(r.decision).toBe('review');
  });
});

describe('imports.match settings and the test door', () => {
  it('reads the defaults, changes them with a reason and If-Match (audited), refuses a wrong range and a viewer', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/imports/match');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ auto: 90, review: 60, gap: 10, can_edit: true });
    const ver = cur.body.version as number;
    const put = (b: object, v: number | null = ver) => admin.api.call('put', '/settings/imports/match', b, v === null ? {} : { 'If-Match': `"${v}"` });
    expect((await put({ auto: 40, review: 30, gap: 10, reason: 'too low' })).status).toBe(422);
    expect((await put({ auto: 80, review: 85, gap: 10, reason: 'review above auto' })).status).toBe(422);
    expect((await put({ auto: 80, review: 55, gap: 5, reason: '' })).status).toBe(422);
    const ok = await put({ auto: 80, review: 55, gap: 5, reason: 'looser during the first loads' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ auto: 80, review: 55, gap: 5 });
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'imports_match_update' AND reason = 'looser during the first loads'`)).toHaveLength(1);
    expect((await put({ auto: 90, review: 60, gap: 10, reason: 'back to the defaults' }, ok.body.version)).status).toBe(200);

    const t = await admin.api.call('post', '/settings/imports/match/test', { kind: 'site', values: ['nothing like this xyz'] });
    expect(t.status).toBe(200);
    expect(t.body.results[0]).toMatchObject({ decision: 'none', candidates: [] });
    expect((await admin.api.call('post', '/settings/imports/match/test', { kind: 'site', values: [] })).status).toBe(422);

    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    expect((await viewer.api.call('get', '/settings/imports/match')).body.can_edit).toBe(false);
    expect((await viewer.api.call('post', '/settings/imports/match/test', { kind: 'site', values: ['x'] })).status).toBe(403);
  });
});
