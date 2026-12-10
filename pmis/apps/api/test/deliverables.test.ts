import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, post, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';
import { PDF } from './doc-helpers';

/** Contract 0.15.226 (migration 0326): the Deliverables register is enabled, site-scoped, linked to a task and a gate of the workflow (Q71). */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;
let taskCode: string;
let gateCode: string;

const OK = { deliverable_no: 'DLV-001', deliverable_kind: 'HLD', title: 'High level design', acceptance_ref: 'ACC-77' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // the shared test database switches the seeded Document Library off; the acceptance type of this feature is on for this suite
  await db.query(`UPDATE document_types SET is_active = true WHERE code = 'DLV_ACCEPTANCE'`);
  t = await team(app, db, 'deliverables', 'deliverables', 5);
  taskCode = (await db.query(`SELECT code FROM task_definitions ORDER BY code LIMIT 1`)).rows[0].code;
  gateCode = (await db.query(`SELECT link_code FROM phase_gate_rules ORDER BY seq LIMIT 1`)).rows[0].link_code;
});
afterAll(async () => {
  await db.end();
});

describe('deliverables register', () => {
  it('is enabled and listed with its lists, its links and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; site_scoped: boolean; fields: { code: string }[] }[]).find((r) => r.register_key === 'deliverables');
    expect(def?.approval_levels).toBe(2);
    expect(def?.site_scoped).toBe(true);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['deliverable_no', 'deliverable_kind', 'task_code', 'gate_code', 'acceptance_ref', 'deliverable_state', 'submitted_date', 'accepted_date']));
    const lists = await db.query(`SELECT catalogue_code, count(*)::int AS n FROM list_values WHERE catalogue_code IN ('DeliverableState', 'DeliverableKind') GROUP BY 1 ORDER BY 1`);
    expect(lists.rows).toEqual([{ catalogue_code: 'DeliverableKind', n: 8 }, { catalogue_code: 'DeliverableState', n: 5 }]);
    expect((await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-DELIVERABLES' AND register_key = 'deliverables'`)).rowCount).toBe(1);
    // the data reset part exists since 0183 and no new table was added
    expect((await db.query(`SELECT 1 FROM data_reset_parts() WHERE code = 'deliverables'`)).rowCount).toBe(1);
  });

  it('seeds the acceptance document type placed on deliverables, optional (LS-1 item 8)', async () => {
    const dt = await db.query(
      `SELECT code, lib_managed, is_active, is_mandatory, published_version FROM document_types WHERE code = 'DLV_ACCEPTANCE'`,
    );
    expect(dt.rows).toEqual([{ code: 'DLV_ACCEPTANCE', lib_managed: true, is_active: true, is_mandatory: false, published_version: 1 }]);
    const pl = await db.query(
      `SELECT pl.kind, pl.register_key, pl.record_type FROM document_type_placements pl JOIN document_types dt ON dt.id = pl.doc_type_id WHERE dt.code = 'DLV_ACCEPTANCE'`,
    );
    expect(pl.rows).toEqual([{ kind: 'register', register_key: 'deliverables', record_type: null }]);
  });

  it('offers the acceptance slot on a new deliverable but never gates submit on it', async () => {
    const rec = await createRec(t, { ...OK, task_code: taskCode, gate_code: gateCode });
    expect(rec.state).toBe('entry');
    const slots = await db.query(
      `SELECT s.status::text AS status FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id WHERE s.register_entity_id = $1 AND dt.code = 'DLV_ACCEPTANCE'`,
      [rec.entity_id],
    );
    expect(slots.rows).toEqual([{ status: 'missing' }]);
    // optional: the record's missing-mandatory list never contains it, so the submit gate is unchanged
    const miss = await db.query(`SELECT public.doc_record_missing_core($1) AS missing`, [rec.entity_id]);
    expect(miss.rows[0].missing).not.toContain('DLV_ACCEPTANCE');
  });

  it('takes the acceptance upload through the existing slot door, with its own permission checks', async () => {
    const rec = await createRec(t, { ...OK, task_code: taskCode, gate_code: gateCode });
    const slots = await t.entry.api.call('get', recPath('deliverables', rec.id, '/slots'));
    expect(slots.status).toBe(200);
    const slot = (slots.body.items as { id: string; doc_code: string }[]).find((x) => x.doc_code === 'DLV_ACCEPTANCE');
    expect(slot).toBeTruthy();
    // the review actor holds no edit right on the module: the door refuses
    const denied = await t.review.api.call('post', recPath('deliverables', rec.id, `/slots/${slot!.id}/files`)).attach('file', PDF, { filename: 'acc.pdf', contentType: 'application/octet-stream' });
    expect(denied.status).toBe(403);
    // the entry actor uploads: the named slot holds the file
    const up = await t.entry.api.call('post', recPath('deliverables', rec.id, `/slots/${slot!.id}/files`)).attach('file', PDF, { filename: 'acc.pdf', contentType: 'application/octet-stream' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const after = await db.query(`SELECT status::text AS status FROM document_slots WHERE id = $1`, [slot!.id]);
    expect(after.rows).toEqual([{ status: 'uploaded' }]);
    // the file downloads through the existing door (GET /files/:id/download), which wants the Documents download grant:
    // a deliverables viewer without it is refused, a viewer holding it downloads
    const DL: [string, string] = ['sites.documents', 'download_documents'];
    const dlUser = await actor(app, db, { level: 'view', regions: [5], grants: [...G('deliverables', 'view'), DL] });
    const noDl = await actor(app, db, { level: 'view', regions: [5], grants: G('deliverables', 'view') });
    expect((await noDl.api.call('get', `/files/${up.body.id}/download`)).status).toBe(403);
    const dl = await dlUser.api.call('get', `/files/${up.body.id}/download`);
    expect(dl.status).toBe(200);
  });

  it('pins a record snapshotted before the type and admits a record without a snapshot', async () => {
    // both fixtures open while the type is inactive: their slot sets are built without it
    await db.query(`UPDATE document_types SET is_active = false WHERE code = 'DLV_ACCEPTANCE'`);
    try {
      const pinned = await createRec(t, { ...OK, task_code: taskCode, gate_code: gateCode });
      const bare = await createRec(t, { ...OK, task_code: taskCode, gate_code: gateCode });
      const has = async (id: string): Promise<boolean> => {
        const s = await t.entry.api.call('get', recPath('deliverables', id, '/slots'));
        expect(s.status).toBe(200);
        return (s.body.items as { doc_code: string }[]).some((x) => x.doc_code === 'DLV_ACCEPTANCE');
      };
      // both really lack the slot before any eligible sync
      expect(await has(pinned.id)).toBe(false);
      expect(await has(bare.id)).toBe(false);
      await db.query(`UPDATE document_types SET is_active = true WHERE code = 'DLV_ACCEPTANCE'`);
      // the pinned fixture's own snapshot predates the type's real publication: the sync never adds the slot to it
      await db.query(`UPDATE document_record_snapshots SET taken_at = TIMESTAMPTZ '2020-01-01' WHERE entity_id = $1`, [pinned.entity_id]);
      expect(await has(pinned.id)).toBe(false);
      // the unsnapshotted fixture receives the slot on its first eligible sync (reading the slots of an entry record syncs it)
      await db.query(`DELETE FROM document_record_snapshots WHERE entity_id = $1`, [bare.entity_id]);
      expect(await has(bare.id)).toBe(true);
    } finally {
      await db.query(`UPDATE document_types SET is_active = true WHERE code = 'DLV_ACCEPTANCE'`);
    }
  });

  it('checks the task and the gate it points at, and asks for the document before review', async () => {
    const badTask = await t.entry.api.call('post', recPath('deliverables'), { site_id: t.site.id, data: { ...OK, task_code: 'NOPE-TASK' } });
    expect(badTask.status, JSON.stringify(badTask.body)).toBe(422);
    expect(JSON.stringify(badTask.body)).toContain('unknown_task');
    const badGate = await t.entry.api.call('post', recPath('deliverables'), { site_id: t.site.id, data: { ...OK, gate_code: 'NOPE-GATE' } });
    expect(badGate.status).toBe(422);
    expect(JSON.stringify(badGate.body)).toContain('unknown_gate');
    const rec = await createRec(t, { ...OK, task_code: taskCode, gate_code: gateCode });
    expect(rec.state).toBe('entry');
    const noDoc = await post(t.entry.api, 'deliverables', rec.id, 'submit', rec.version);
    expect(noDoc.status, JSON.stringify(noDoc.body)).toBe(422);
    expect(JSON.stringify(noDoc.body)).toContain('document_required');
    // the document is a file of a document slot of the record (planted by the migration role, as the Meetings test does)
    const U = Date.now().toString(36);
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Deliverable', now()) RETURNING id`, [`DLV${U}`]);
    const slot = await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status, register_entity_id, register_key) VALUES ($1, $2, $3, 'uploaded', $4, 'deliverables') RETURNING id`,
      [t.site.id, (await db.query(`SELECT region_id FROM sites WHERE id = $1`, [t.site.id])).rows[0].region_id, dt.rows[0].id, rec.entity_id]);
    const file = await db.query(`INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
      VALUES ($1, gen_random_uuid(), 'deliverable.pdf', 'deliverable.pdf', $2, 'application/pdf', 10, 'x', $3) RETURNING id`, [slot.rows[0].id, `dlv/${U}`, t.entry.user.id]);
    await db.query(`UPDATE register_records SET data = data || jsonb_build_object('deliverable_file', $2::text) WHERE id = $1`, [rec.id, file.rows[0].id]);
    const cur = await t.entry.api.call('get', recPath('deliverables', rec.id));
    const done = await approveAll(t, rec.id, cur.body.version ?? rec.version);
    expect(done.state).toBe('approved');
  });
});
