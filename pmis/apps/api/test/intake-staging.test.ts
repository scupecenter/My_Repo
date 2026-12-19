import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 1629 (data intake DI-3): staging and the review queue. Accepting writes an alias and the decision only; there is no automatic acceptance. */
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

describe('data intake review queue', () => {
  it('stages names, pre-selects a match, accepts with one click, and writes only an alias and the decision', async () => {
    const admin = await plainAdmin(app, db);
    const site = await makeSite(db, 3, { prefix: 'DI3' });
    const tag = Date.now();
    await db.query(`UPDATE sites SET name = $2 WHERE id = $1`, [site.id, `Hilltop Relay ${tag}`]);
    const writtenSame = `hilltop-relay ${tag}`;
    const writtenOdd = `Hilltop Relay Stn ${tag}`;
    const unknown = `zzqx nothing ${tag}`;

    const bad = await admin.api.call('post', '/import-intake/stage', { kind: 'site', values: [] });
    expect(bad.status).toBe(422);
    const st = await admin.api.call('post', '/import-intake/stage', { kind: 'site', batch: `t${tag}`, values: [writtenSame, { value: writtenOdd, source: 'plan.xlsx' }, unknown, site.code, writtenSame] });
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ staged: 3, already_known: 1, already_waiting: 1 });

    const queue = await admin.api.call('get', `/import-intake?batch=t${tag}`);
    expect(queue.body.items).toHaveLength(3);
    const byValue = (v: string) => queue.body.items.find((x: { value: string }) => x.value === v);
    expect(byValue(writtenSame)).toMatchObject({ decision: 'match', preselected: true, status: 'pending' });
    expect(byValue(unknown)).toMatchObject({ preselected: false, decision: 'none' });
    expect(byValue(writtenOdd).preselected).toBe(false);
    expect(queue.body.items[0].value).toBe(writtenSame);

    // another record chosen for several rows is refused; accepting a row with no candidate fails without changing it
    expect((await admin.api.call('post', '/import-intake/decide', { action: 'accept', ids: [byValue(unknown).id, byValue(writtenOdd).id], target: site.code, reason: 'two rows' })).status).toBe(422);
    const noCand = await admin.api.call('post', '/import-intake/decide', { action: 'accept', ids: [byValue(unknown).id], reason: 'no candidate here' });
    expect(noCand.body).toMatchObject({ accepted: 0, failed: [{ reason: 'no_candidate' }] });
    expect((await admin.api.call('post', '/import-intake/decide', { action: 'accept', batch: `t${tag}`, reason: '' })).status).toBe(422);

    const one = await admin.api.call('post', '/import-intake/decide', { action: 'accept', batch: `t${tag}`, reason: 'pre-selected rows checked' });
    expect(one.body).toMatchObject({ accepted: 1, rejected: 0, conflicts: 0, failed: [] });
    const row = (await q<{ status: string; target_id: string; decided_by: string }>(db, `SELECT status, target_id, decided_by FROM intake_staged WHERE id = $1`, [byValue(writtenSame).id]))[0]!;
    expect(row).toMatchObject({ status: 'accepted', target_id: site.id });
    expect((await q<{ r: { status: string; target_id: string } }>(db, `SELECT entity_alias_resolve('site', $1) AS r`, [writtenSame]))[0]!.r).toMatchObject({ status: 'mapped', target_id: site.id });

    // DI-4: the accepted name is kept as a learned alias; saved again by a person it is manual
    const learned = await admin.api.call('get', '/import-aliases?kind=site');
    expect(learned.body.items.find((x: { target: string }) => x.target === site.code)).toMatchObject({ source: 'learned' });
    const again = await admin.api.call('post', '/import-intake/stage', { kind: 'site', values: [writtenSame] });
    expect(again.body).toMatchObject({ staged: 0, already_known: 1 });
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'intake.accept' AND entity_id = $1`, [byValue(writtenSame).id])).toHaveLength(1);
    expect((await q<{ name: string }>(db, `SELECT name FROM sites WHERE id = $1`, [site.id]))[0]!.name).toBe(`Hilltop Relay ${tag}`);

    // a review row accepted with the record chosen by hand, and one rejected: no alias for the rejected one
    const hand = await admin.api.call('post', '/import-intake/decide', { action: 'accept', ids: [byValue(writtenOdd).id], target: site.code, reason: 'same site, abbreviated' });
    expect(hand.body).toMatchObject({ accepted: 1 });
    const rej = await admin.api.call('post', '/import-intake/decide', { action: 'reject', ids: [byValue(unknown).id], reason: 'not a site' });
    expect(rej.body).toMatchObject({ rejected: 1 });
    expect(await q(db, `SELECT 1 FROM entity_aliases WHERE kind = 'site' AND alias = alias_norm($1)`, [unknown])).toHaveLength(0);
    const done = await admin.api.call('get', `/import-intake?status=accepted&batch=t${tag}`);
    expect(done.body.items).toHaveLength(2);
    expect(done.body.counts.accepted).toBeGreaterThanOrEqual(2);
    expect((await admin.api.call('get', '/import-intake?status=nonsense')).status).toBe(422);
  });

  it('marks a row conflict when its name already means another record, and keeps the queue for holders of the right only', async () => {
    const admin = await plainAdmin(app, db);
    const a = await makeSite(db, 3, { prefix: 'DI3A' });
    const b = await makeSite(db, 3, { prefix: 'DI3B' });
    const written = `Shared Name ${Date.now()}`;
    await admin.api.call('put', '/import-aliases', { kind: 'site', alias: written, target: a.code, reason: 'first meaning' });
    await db.query(`INSERT INTO intake_staged (batch, kind, value, value_norm, decision, top_score, candidates, preselected)
                    VALUES ('conflict', 'site', $1, alias_norm($1), 'review', 70, $2::jsonb, false)`, [written, JSON.stringify([{ target_id: b.id, code: b.code, label: 'x', score: 70, reason: 'similar' }])]);
    const id = (await q<{ id: string }>(db, `SELECT id FROM intake_staged WHERE batch = 'conflict' AND value = $1`, [written]))[0]!.id;
    const r = await admin.api.call('post', '/import-intake/decide', { action: 'accept', ids: [id], reason: 'try the other record' });
    expect(r.body).toMatchObject({ accepted: 0, conflicts: 1 });
    expect((await q<{ r: { target_id: string } }>(db, `SELECT entity_alias_resolve('site', $1) AS r`, [written]))[0]!.r.target_id).toBe(a.id);

    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    expect((await viewer.api.call('get', '/import-intake')).status).toBe(403);
    expect((await viewer.api.call('post', '/import-intake/stage', { kind: 'site', values: ['x'] })).status).toBe(403);
    expect((await viewer.api.call('post', '/import-intake/decide', { action: 'reject', ids: [id], reason: 'not mine' })).status).toBe(403);
  });
  it('merges a duplicate contractor into the one that stays: the references and the aliases move, the duplicate is hidden, and a clash refuses', async () => {
    const admin = await plainAdmin(app, db);
    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    const tag = `CM${Date.now()}`;
    const mk = async (name: string) => (await q<{ id: string }>(db, `INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [name]))[0]!.id;
    const keep = await mk(`${tag} Keep Co`), dup = await mk(`${tag} Dup Co`);
    await q(db, `INSERT INTO external_teams (party_id, name) VALUES ($1, 'Crew A'), ($2, 'Crew B')`, [keep, dup]);
    await q(db, `INSERT INTO entity_aliases (kind, alias, target_id, label, is_active) VALUES ('contractor', public.alias_norm($1), $2, $3, true)`, [`dupco ${tag}`, dup, `${tag} Dup Co`]);
    expect((await viewer.api.call('get', `/settings/contractor-merge/preview?keep=${encodeURIComponent(`${tag} Keep Co`)}&duplicate=${encodeURIComponent(`${tag} Dup Co`)}`)).status).toBe(403);
    const pv = await admin.api.call('get', `/settings/contractor-merge/preview?keep=${encodeURIComponent(`${tag} Keep Co`)}&duplicate=${encodeURIComponent(`${tag} Dup Co`)}`);
    expect(pv.status).toBe(200);
    expect(pv.body).toMatchObject({ ok: true, aliases: 1 });
    expect(pv.body.moves.some((m: { table: string; rows: number }) => m.table.includes('external_teams') && m.rows === 1)).toBe(true);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep: keep, duplicate: keep, reason: 'same one twice' })).status).toBe(422);
    const ok = await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: 'entered twice' });
    expect(ok.status).toBe(200);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM external_teams WHERE party_id = $1`, [keep]))[0]!.n).toBe('2');
    expect((await q<{ is_active: boolean; merged_into_party_id: string }>(db, `SELECT is_active, merged_into_party_id FROM external_parties WHERE id = $1`, [dup]))[0]).toMatchObject({ is_active: false, merged_into_party_id: keep });
    expect((await q<{ target_id: string }>(db, `SELECT target_id FROM entity_aliases WHERE kind = 'contractor' AND alias = public.alias_norm($1)`, [`dupco ${tag}`]))[0]!.target_id).toBe(keep);
    expect((await admin.api.call('get', '/settings/contractor-merge/log')).body.items.some((x: { duplicate_id: string }) => x.duplicate_id === dup)).toBe(true);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: 'already hidden' })).status).toBe(422);
    // a team name both use: the merge refuses and nothing moves
    const k2 = await mk(`${tag} K2`), d2 = await mk(`${tag} D2`);
    await q(db, `INSERT INTO external_teams (party_id, name) VALUES ($1, 'Same Crew'), ($2, 'Same Crew')`, [k2, d2]);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep: k2, duplicate: d2, reason: 'team clash' })).status).toBe(422);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM external_teams WHERE party_id = $1`, [d2]))[0]!.n).toBe('1');
  });

  it('lets a holder of templates edit merge duplicate sites only while the setting is on; the System Admin always may', async () => {
    const admin = await plainAdmin(app, db);
    const owner = await actor(app, db, { grants: G('templates', 'view', 'edit'), regions: null, modules: null });
    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    const mk = async (tag: string) => ({ keep: await makeSite(db, 3, { prefix: `${tag}K` }), dup: await makeSite(db, 3, { prefix: `${tag}D` }) });
    const set = async (on: boolean) => {
      const cur = await admin.api.call('get', '/settings/imports/merge');
      return admin.api.call('put', '/settings/imports/merge', { templates_owner: on, reason: 'test the merge door' }, { 'If-Match': `"${cur.body.version}"` });
    };
    expect((await owner.api.call('get', '/settings/imports/merge')).body).toMatchObject({ templates_owner: false, default: false, can_merge: false });
    expect((await set(true)).status).toBe(200);
    expect((await owner.api.call('get', '/settings/imports/merge')).body).toMatchObject({ templates_owner: true, can_merge: true, can_edit: false });
    expect((await viewer.api.call('get', '/settings/imports/merge')).body.can_merge).toBe(false);
    expect((await viewer.api.call('get', '/settings/site-merge/log')).status).toBe(403);

    const one = await mk('DM1');
    const ok = await owner.api.call('post', '/settings/site-merge', { keep: one.keep.id, duplicate: one.dup.id, reason: 'same site entered twice' });
    expect(ok.status).toBe(200);
    expect((await q<{ merged_into_site_id: string; is_active: boolean }>(db, `SELECT merged_into_site_id, is_active FROM sites WHERE id = $1`, [one.dup.id]))[0]).toMatchObject({ merged_into_site_id: one.keep.id, is_active: false });
    expect((await owner.api.call('get', '/settings/site-merge/log')).body.items.some((x: { duplicate_id: string }) => x.duplicate_id === one.dup.id)).toBe(true);

    expect((await set(false)).status).toBe(200);
    const two = await mk('DM2');
    expect((await owner.api.call('post', '/settings/site-merge', { keep: two.keep.id, duplicate: two.dup.id, reason: 'the setting is off' })).status).toBe(403);
    expect((await owner.api.call('get', `/settings/site-merge/preview?keep=${two.keep.id}&duplicate=${two.dup.id}`)).status).toBe(403);
    expect((await viewer.api.call('post', '/settings/site-merge', { keep: two.keep.id, duplicate: two.dup.id, reason: 'not allowed' })).status).toBe(403);
    expect((await admin.api.call('post', '/settings/site-merge', { keep: two.keep.id, duplicate: two.dup.id, reason: 'the admin always may' })).status).toBe(200);
    expect((await owner.api.call('put', '/settings/imports/merge', { templates_owner: true, reason: 'not an admin' }, { 'If-Match': '"1"' })).status).toBe(403);
    await set(false);
  });

  it('the merge setting is not for a user without the Imports or Settings rights, and changing it needs step-up (9342)', async () => {
    const nobody = await actor(app, db, { grants: G('documents', 'view'), regions: null, modules: null });
    expect((await nobody.api.call('get', '/settings/imports/merge')).status).toBe(403);
    const fresh = await plainAdmin(app, db, false); // signed in, no step-up
    const res = await fresh.api.call('put', '/settings/imports/merge', { templates_owner: false, reason: 'step-up first' }, { 'If-Match': '"0"' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('step_up_required');
  });

  it('merges a duplicate contractor into the one that stays: the references and the aliases move, the duplicate is hidden, and a clash refuses', async () => {
    const admin = await plainAdmin(app, db);
    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    const tag = `CM${Date.now()}`;
    const mk = async (name: string) => (await q<{ id: string }>(db, `INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [name]))[0]!.id;
    const keep = await mk(`${tag} Keep Co`), dup = await mk(`${tag} Dup Co`);
    await q(db, `INSERT INTO external_teams (party_id, name) VALUES ($1, 'Crew A'), ($2, 'Crew B')`, [keep, dup]);
    await q(db, `INSERT INTO entity_aliases (kind, alias, target_id, label, is_active) VALUES ('contractor', public.alias_norm($1), $2, $3, true)`, [`dupco ${tag}`, dup, `${tag} Dup Co`]);
    expect((await viewer.api.call('get', `/settings/contractor-merge/preview?keep=${encodeURIComponent(`${tag} Keep Co`)}&duplicate=${encodeURIComponent(`${tag} Dup Co`)}`)).status).toBe(403);
    const pv = await admin.api.call('get', `/settings/contractor-merge/preview?keep=${encodeURIComponent(`${tag} Keep Co`)}&duplicate=${encodeURIComponent(`${tag} Dup Co`)}`);
    expect(pv.status).toBe(200);
    expect(pv.body).toMatchObject({ ok: true, aliases: 1 });
    expect(pv.body.moves.some((m: { table: string; rows: number }) => m.table.includes('external_teams') && m.rows === 1)).toBe(true);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep: keep, duplicate: keep, reason: 'same one twice' })).status).toBe(422);
    const ok = await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: 'entered twice' });
    expect(ok.status).toBe(200);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM external_teams WHERE party_id = $1`, [keep]))[0]!.n).toBe('2');
    expect((await q<{ is_active: boolean; merged_into_party_id: string }>(db, `SELECT is_active, merged_into_party_id FROM external_parties WHERE id = $1`, [dup]))[0]).toMatchObject({ is_active: false, merged_into_party_id: keep });
    expect((await q<{ target_id: string }>(db, `SELECT target_id FROM entity_aliases WHERE kind = 'contractor' AND alias = public.alias_norm($1)`, [`dupco ${tag}`]))[0]!.target_id).toBe(keep);
    expect((await admin.api.call('get', '/settings/contractor-merge/log')).body.items.some((x: { duplicate_id: string }) => x.duplicate_id === dup)).toBe(true);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: 'already hidden' })).status).toBe(422);
    // a team name both use: the merge refuses and nothing moves
    const k2 = await mk(`${tag} K2`), d2 = await mk(`${tag} D2`);
    await q(db, `INSERT INTO external_teams (party_id, name) VALUES ($1, 'Same Crew'), ($2, 'Same Crew')`, [k2, d2]);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep: k2, duplicate: d2, reason: 'team clash' })).status).toBe(422);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM external_teams WHERE party_id = $1`, [d2]))[0]!.n).toBe('1');
  });

  it('duplicate-merge thresholds are off by default, audited with If-Match, and the manual merge stays available (10840)', async () => {
    const admin = await plainAdmin(app, db);
    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    expect((await viewer.api.call('get', '/settings/contractor-merge/settings')).status).toBe(403);
    const cur = await admin.api.call('get', '/settings/contractor-merge/settings');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: false, similarity_threshold: 0.9, candidate_threshold: 0.4, require_preview: true, require_reason: true });
    const put = (body: Record<string, unknown>, version?: number) =>
      admin.api.call('put', '/settings/contractor-merge/settings', body, version === undefined ? {} : { 'If-Match': `"${version}"` });
    const cfg = { enabled: true, similarity_threshold: 0.8, candidate_threshold: 0.5, require_preview: true, require_reason: true, reason: 'tune the suggestion' };
    expect((await put(cfg)).status).toBe(428);
    expect((await put(cfg, cur.body.version + 9)).status).toBe(412);
    expect((await put({ ...cfg, candidate_threshold: 0.95 }, cur.body.version)).status).toBe(422);
    expect((await put({ ...cfg, similarity_threshold: 1.5 }, cur.body.version)).status).toBe(422);
    const saved = await put(cfg, cur.body.version);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, similarity_threshold: 0.8, candidate_threshold: 0.5, version: cur.body.version + 1 });
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'duplicate_merge_settings' AND entity_id = 'imports.duplicate_merge'`)).not.toHaveLength(0);
    // preview reports the pair similarity against the thresholds; a dissimilar pair is still mergeable by hand
    const tag = `DM${Date.now()}`;
    const mk = async (name: string) => (await q<{ id: string }>(db, `INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [name]))[0]!.id;
    const keep = await mk(`${tag} Alpha Works`), dup = await mk(`${tag} Zebra Holdings`);
    const pv = await admin.api.call('get', `/settings/contractor-merge/preview?keep=${keep}&duplicate=${dup}`);
    expect(pv.status).toBe(200);
    expect(pv.body.ok).toBe(true);
    expect(typeof pv.body.similarity).toBe('number');
    expect(pv.body.duplicate_merge).toMatchObject({ enabled: true, similarity_threshold: 0.8 });
    expect(pv.body.auto_suggested).toBe(pv.body.similarity >= 0.8);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: '' })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/contractor-merge', { keep, duplicate: dup, reason: 'manual merge below threshold' })).status).toBe(200);
    // restore the defaults for the other tests
    const now = await admin.api.call('get', '/settings/contractor-merge/settings');
    expect((await put({ enabled: false, similarity_threshold: 0.9, candidate_threshold: 0.4, require_preview: true, require_reason: true, reason: 'restore defaults' }, now.body.version)).status).toBe(200);
  });
});
