import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StorageService } from '../src/documents/storage.service';
import { q } from './calc-helpers';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** Migrations 4480/4481 (unification U-22 steps 4 and 5): the snag photos of 0046 onto document slots - a mirror document
 *  type per (snag type, shot type), one ownerless slot per (snag, shot type) named in candidate_label, one slot file per
 *  photo (the file id IS the photo id) kept in step by trigger, and the two guarded read switches 'u22.snag_photos' and
 *  'u22.media_gallery'. The gallery's snag branch reads the file facts from the slot file when the source is slots. */
let app: NestExpressApplication;
let db: PgClient;
let viewer: Actor; // Quality and Documents view in region 5, like the gallery suite
const ids: Record<string, string> = {};

const addPhoto = async (over = ''): Promise<string> =>
  (await db.query(
    `INSERT INTO snag_photos (snag_id, storage_key, mime_type, size_bytes, sha256, uploaded_by ${over ? ', ' + over.split('=')[0] : ''}) VALUES ($1, $2, 'image/png', $3, $4, $5 ${over ? ', ' + over.split('=')[1] : ''}) RETURNING id`,
    [ids.snag, `docs/2026/12/${randomUUID()}`, 12345, 'c'.repeat(64), ids.admin])).rows[0].id as string;

/** The blocking count of accepted photos of the test snag, read from the rows (0046) and from the slot files (4480). */
const counts = async (): Promise<{ rows: number; slots: number }> => {
  const rows = (await db.query(`SELECT count(*)::int AS n FROM snag_photos p WHERE p.snag_id = $1 AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = 'accepted'`, [ids.snag])).rows[0].n as number;
  const slots = (await db.query(
    `SELECT count(*)::int AS n FROM document_slots sl JOIN document_files f ON f.slot_id = sl.id AND f.is_current AND f.withdrawn_at IS NULL
     JOIN document_types dt ON dt.id = sl.doc_type_id AND dt.code LIKE 'snagphoto\\_%'
     WHERE starts_with(sl.candidate_label, 'snag:' || $1 || ':')`, [ids.snag])).rows[0].n as number;
  return { rows, slots };
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  ids.admin = (await db.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id as string;
  viewer = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('quality', 'view'), ...G('sites.documents', 'view', 'download_documents')], regions: [5], modules: null });
  const site = await makeSite(db, 5);
  ids.site = site.id;
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'U22 snag') RETURNING id, code`, [`U22${randomUUID().slice(0, 5).toUpperCase()}`]);
  ids.snagType = st.rows[0].id;
  ids.typeCode = st.rows[0].code;
  ids.snag = (await db.query(`INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by) VALUES ($1, 5, $2, 'TE', 'u22', $3) RETURNING id`, [site.id, ids.snagType, ids.admin])).rows[0].id;
});
afterAll(async () => {
  // put the switches back to their defaults even when a check fails midway
  await db.query(`SELECT admin_set_u22_snag_photos_read('row', 'suite cleanup', NULL)`).catch(() => undefined);
  await db.query(`SELECT admin_set_u22_media_gallery_read('row', 'suite cleanup', NULL)`).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('u22 snag photo slots (4480)', () => {
  it('mirrors a photo as a slot and a slot file with the photo id, no owner column', async () => {
    ids.photo = await addPhoto();
    const types = await q<{ code: string; mirrored: boolean }>(db, `SELECT dt.code, EXISTS (
      SELECT 1 FROM document_type_versions v JOIN document_type_placements p ON p.doc_type_id = v.doc_type_id AND p.kind = 'qc'
      WHERE v.doc_type_id = dt.id AND v.version_no = 1) AS mirrored
      FROM document_types dt WHERE dt.code = $1`, [`snagphoto_${ids.typeCode}_photo`]);
    expect(types).toHaveLength(1);
    expect(types[0]!.mirrored).toBe(true);
    const slots = await q<{ candidate_label: string; owned: number; site_id: string }>(db,
      `SELECT candidate_label, num_nonnulls(task_id, register_entity_id, daily_plan_row_id, status_update_id, party_id)::int AS owned, site_id::text
       FROM document_slots WHERE candidate_label = $1`, [`snag:${ids.snag}:photo`]);
    expect(slots).toHaveLength(1);
    expect(slots[0]!.owned).toBe(0);
    expect(slots[0]!.site_id).toBe(ids.site);
    const files = await q<{ id: string; file_group_id: string; version: number; is_current: boolean }>(db,
      `SELECT f.id::text, f.file_group_id::text, f.version, f.is_current FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id WHERE sl.candidate_label = $1`, [`snag:${ids.snag}:photo`]);
    expect(files).toEqual([{ id: ids.photo, file_group_id: ids.photo, version: 1, is_current: true }]);
  });

  it('keeps the mirror in step on withdraw and reject (the only writes the photo guard allows)', async () => {
    await db.query(`UPDATE snag_photos SET withdrawn_at = now(), withdrawn_by = $2 WHERE id = $1`, [ids.photo, ids.admin]);
    const w = await q<{ withdrawn: boolean; current: boolean }>(db, `SELECT withdrawn_at IS NOT NULL AS withdrawn, is_current AS current FROM document_files WHERE id = $1`, [ids.photo]);
    expect(w).toEqual([{ withdrawn: true, current: true }]);
    ids.photo2 = await addPhoto();
    await db.query(`UPDATE snag_photos SET rejected_at = now(), review_note = 'u22 reject' WHERE id = $1`, [ids.photo2]);
    const r = await q<{ current: boolean }>(db, `SELECT is_current AS current FROM document_files WHERE id = $1`, [ids.photo2]);
    expect(r).toEqual([{ current: false }]);
  });

  it('keeps the blocking counts identical read from the rows and from the slots', async () => {
    ids.photo3 = await addPhoto();
    const before = await counts();
    expect(before.rows).toBeGreaterThan(0);
    expect(before.slots).toBe(before.rows);
    // a photo set to pending_evidence drops out of both counts
    await db.query(`UPDATE snag_photos SET evidence_status = 'pending_evidence', evidence_note = 'u22 evidence' WHERE id = $1`, [ids.photo3]);
    expect((await q<{ current: boolean }>(db, `SELECT is_current AS current FROM document_files WHERE id = $1`, [ids.photo3]))[0]!.current).toBe(false);
    const after = await counts();
    expect(after.slots).toBe(after.rows);
    expect(after.rows).toBe(before.rows - 1);
    await db.query(`UPDATE snag_photos SET evidence_status = 'accepted' WHERE id = $1`, [ids.photo3]);
    // the two flow functions of 055 carry the switch
    for (const fn of ['qc_transition_snag', 'qc_snag_snap']) {
      const def = (await db.query(`SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.proname = $1 ORDER BY p.oid DESC LIMIT 1`, [fn])).rows[0].d as string;
      expect(def).toContain('u22_snag_photos_file_from');
    }
  });

  it('the read switch is guarded, needs a reason and If-Match, and is audited', async () => {
    expect((await q<{ f: string }>(db, `SELECT u22_snag_photos_file_from() AS f`))[0]!.f).toBe('row');
    await expect(db.query(`UPDATE settings SET value = '{"file_from": "slots"}' WHERE key = 'u22.snag_photos'`)).rejects.toThrow();
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('put', '/settings/snag-photos-storage', { file_from: 'sideways', reason: 'not a source' })).status).toBe(422);
    const g = await api.call('get', '/settings/snag-photos-storage');
    expect(g.status).toBe(200);
    expect(g.body.file_from).toBe('row');
    const h = { 'If-Match': `"${g.body.version}"` };
    const set = await api.call('put', '/settings/snag-photos-storage', { file_from: 'slots', reason: 'prove the switch' }, h);
    expect(set.status).toBe(200);
    expect(set.body.file_from).toBe('slots');
    try {
      expect((await q<{ f: string }>(db, `SELECT u22_snag_photos_file_from() AS f`))[0]!.f).toBe('slots');
      const stale = await api.call('put', '/settings/snag-photos-storage', { file_from: 'row', reason: 'stale version' }, h);
      expect(stale.status).toBe(412);
      const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'u22_snag_photos_read_update'`);
      expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    } finally {
      expect((await api.call('put', '/settings/snag-photos-storage', { file_from: 'row', reason: 'back to the row' })).status).toBe(200);
    }
  });

  it('downloads the photo from the slot file when the switch is slots, and 404s an unmirrored photo', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'); // bytes only need to round-trip
    const keyOf = `docs/2026/12/${randomUUID()}`;
    await app.get(StorageService).store.putGenerated(keyOf, png);
    const mirrored = (await db.query(
      `INSERT INTO snag_photos (snag_id, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1, $2, 'image/png', $3, $4, $5) RETURNING id`,
      [ids.snag, keyOf, png.length, 'd'.repeat(64), ids.admin])).rows[0].id as string;
    // a photo written before the mirror (no slot file)
    await db.query(`ALTER TABLE snag_photos DISABLE TRIGGER z_u22_snag_photo_slot`);
    let unmirrored = '';
    try {
      unmirrored = (await db.query(
        `INSERT INTO snag_photos (snag_id, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1, $2, 'image/png', 10, $3, $4) RETURNING id`,
        [ids.snag, `docs/2026/12/${randomUUID()}`, 'e'.repeat(64), ids.admin])).rows[0].id as string;
    } finally {
      await db.query(`ALTER TABLE snag_photos ENABLE TRIGGER z_u22_snag_photo_slot`);
    }
    expect(await q(db, `SELECT 1 FROM document_files WHERE id = $1`, [unmirrored])).toHaveLength(0);
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('put', '/settings/snag-photos-storage', { file_from: 'slots', reason: 'download from slots' })).status).toBe(200);
    try {
      const got = await viewer.api.call('get', `/documents/files/${mirrored}/download`).buffer(true).parse((res, cb) => {
        const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c)));
      });
      expect(got.status).toBe(200);
      expect((got.body as Buffer).equals(png)).toBe(true);
      expect((await viewer.api.call('get', `/documents/files/${unmirrored}/download`)).status).toBe(404);
    } finally {
      expect((await api.call('put', '/settings/snag-photos-storage', { file_from: 'row', reason: 'back to the row' })).status).toBe(200);
    }
  });
});

describe('u22 media gallery snag source (4481)', () => {
  it('the gallery lists the same snag photos under row and under slots, and hides an unmirrored photo under slots', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const listed = async (): Promise<string[]> => {
      const r = await viewer.api.call('get', `/media/items?site_id=${ids.site}&source=snags`);
      expect(r.status).toBe(200);
      return (r.body.items as { id: string }[]).map((x) => x.id).sort();
    };
    const underRow = await listed();
    expect(underRow).toContain(ids.photo3);
    const set = await api.call('put', '/media/settings/snag-source', { snag_photos_from: 'slots', reason: 'gallery from slots' });
    expect(set.status).toBe(200);
    expect(set.body.snag_photos_from).toBe('slots');
    try {
      expect((await q<{ f: string }>(db, `SELECT u22_media_gallery_snag_from() AS f`))[0]!.f).toBe('slots');
      const underSlots = await listed();
      expect(underSlots).toContain(ids.photo3);
      expect(underSlots.length).toBeLessThanOrEqual(underRow.length);
    } finally {
      expect((await api.call('put', '/media/settings/snag-source', { snag_photos_from: 'row', reason: 'back to the row' })).status).toBe(200);
    }
    expect(await listed()).toEqual(underRow);
  });

  it('the gallery switch is guarded and validated', async () => {
    await expect(db.query(`UPDATE settings SET value = '{"snag_photos_from": "slots"}' WHERE key = 'u22.media_gallery'`)).rejects.toThrow();
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('put', '/media/settings/snag-source', { snag_photos_from: 'sideways', reason: 'not a source' })).status).toBe(422);
    const g = await api.call('get', '/media/settings/snag-source');
    expect(g.status).toBe(200);
    expect(g.body.snag_photos_from).toBe('row');
  });

  it('owns the new functions to the definer', async () => {
    const rows = await q<{ proname: string; owner: string }>(db,
      `SELECT p.proname, p.proowner::regrole::text AS owner FROM pg_proc p
       WHERE p.proname IN ('u22_snag_doc_type_ensure', 'u22_snag_photo_slot_sync', 'u22_snag_photos_file_from',
         'u22_snag_photos_read_json', 'admin_set_u22_snag_photos_read', 'u22_media_gallery_snag_from',
         'u22_media_gallery_read_json', 'admin_set_u22_media_gallery_read')`);
    expect(rows.length).toBe(8);
    for (const r of rows) expect(r.owner).toBe('pmis_definer');
  });

  it('the switch readers are gated for the app role: the doors need a signed-in actor, the workers stay definer-only (strict door scan)', async () => {
    await expect(db.query(`SELECT u22_snag_photos_file_from()`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query(`SELECT u22_media_gallery_snag_from()`)).rejects.toMatchObject({ code: '42501' });
    expect((await db.query(`SELECT has_function_privilege('pmis_app', 'u22_snag_photos_file_from_unchecked()', 'EXECUTE') AS r`)).rows[0].r).toBe(false);
    expect((await db.query(`SELECT has_function_privilege('pmis_app', 'u22_media_gallery_snag_from_unchecked()', 'EXECUTE') AS r`)).rows[0].r).toBe(false);
  });
});
