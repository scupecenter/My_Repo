import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, recPath } from './reg-helpers';
import { day, downloadTemplate, fillTemplate, load, uploadFile } from './tpl-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * LNK-20 (migration 4580, contract 0.15.4580): the link custom field with live data.
 *   - a region-limited caller gets no label and no lookup for a target they cannot read (the id stands alone);
 *   - the save check refuses a record the caller cannot read;
 *   - an import resolves a known record number and reports link_not_found for an unknown, ambiguous or unreadable one.
 * Region 6, synthetic records only. The link field joins the Meetings template, so this suite holds the
 * template/fields advisory lock (770101) for its whole run, like the other template suites.
 */
const R = 6;
const TAG = randomBytes(3).toString('hex').toUpperCase();
const CODE = `lnk_probe_${randomBytes(3).toString('hex')}`;
const LABEL = `Link probe ${TAG}`;
const N1 = `PO-L${TAG}-1`; // one region-6 record: resolves
const N2 = `PO-L${TAG}-2`; // two region-6 records share it: ambiguous
const N5 = `PO-L${TAG}-5`; // a region-5 record: not readable by the region-6 caller

let app: NestExpressApplication;
let db: PgClient;
let entry: Actor;
let e6 = ''; //  procurement record, region 6, number N1
let e5 = ''; //  procurement record, region 5, number N5

const labelOf = (api: Actor['api'], id: string) =>
  api.call('get', `/custom-links/label?target=record&register_key=procurement&id=${id}`);
const findOf = (api: Actor['api'], text: string) =>
  api.call('get', `/custom-links/find?target=record&register_key=procurement&number_field=po_wo_no&text=${encodeURIComponent(text)}`);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query('SELECT pg_advisory_lock(770101)');
  await plainAdmin(app, db);
  entry = await actor(app, db, {
    level: 'entry',
    grants: [...G('meetings', 'view', 'create', 'edit'), ...G('templates', 'view', 'import', 'download_documents')],
    regions: [R],
    modules: null,
  });
  // entry on the global Meetings cells
  await db.query(`DELETE FROM matrix_cells WHERE register_key = 'meetings' AND level = 1 AND region_id IS NULL`);
  const c = await db.query(
    `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('meetings', 1, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`,
  );
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, entry.user.id]);

  // synthetic procurement records, written as the superuser (the seed path)
  const rec = async (region: number, no: string): Promise<string> =>
    (
      await db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, current_level, data)
         VALUES (gen_random_uuid(), 1, 'procurement', NULL, $1, false, 'entry', true, 1, $2::jsonb) RETURNING entity_id`,
        [region, JSON.stringify({ scope: 'CW', delivery: 'Outsourced', po_wo_no: no })],
      )
    ).rows[0].entity_id as string;
  e6 = await rec(R, N1);
  await rec(R, N2); // two region-6 records share N2: an ambiguous lookup
  await rec(R, N2);
  e5 = await rec(5, N5);

  // the link field on Meetings: a record link into Procurement, named by po_wo_no
  await db.query(
    `INSERT INTO field_definitions (entity_type, code, label_en, label_ar, data_type, in_templates, is_active, validation)
     VALUES ('meeting', $1, $2, 'رابط', 'link', true, true, $3::jsonb)`,
    [CODE, LABEL, JSON.stringify({ link_target: 'record', register_key: 'procurement', number_field: 'po_wo_no' })],
  );
});

afterAll(async () => {
  await db.query(`UPDATE field_definitions SET is_active = false WHERE code = $1`, [CODE]);
  await db.query('SELECT pg_advisory_unlock(770101)');
  await db.end();
  await app.close();
});

describe('LNK-20: the caller sees only what they may read', () => {
  it('labels a readable record and hides an unreadable one (the id stands alone)', async () => {
    const yes = await labelOf(entry.api, e6);
    expect(yes.status, JSON.stringify(yes.body)).toBe(200);
    expect(yes.body.link).toMatchObject({ href: expect.stringContaining(e6) });
    expect(typeof yes.body.link.label).toBe('string');
    expect(yes.body.link.label.length).toBeGreaterThan(0);

    const no = await labelOf(entry.api, e5);
    expect(no.status, JSON.stringify(no.body)).toBe(200);
    expect(no.body.link).toBeNull();
  });

  it('finds by the record number, accepts an id as it is, and never guesses', async () => {
    const known = await findOf(entry.api, N1);
    expect(known.status, JSON.stringify(known.body)).toBe(200);
    expect(known.body.link).toMatchObject({ id: e6, href: expect.stringContaining(e6) });

    const byId = await findOf(entry.api, e6);
    expect(byId.status, JSON.stringify(byId.body)).toBe(200);
    expect(byId.body.link).toMatchObject({ id: e6 });

    const ambiguous = await findOf(entry.api, N2);
    expect(ambiguous.status, JSON.stringify(ambiguous.body)).toBe(200);
    expect(ambiguous.body.link).toBeNull();

    const unreadable = await findOf(entry.api, N5);
    expect(unreadable.status, JSON.stringify(unreadable.body)).toBe(200);
    expect(unreadable.body.link).toBeNull();

    const unknown = await findOf(entry.api, `NOPE-${TAG}`);
    expect(unknown.status, JSON.stringify(unknown.body)).toBe(200);
    expect(unknown.body.link).toBeNull();
  });

  it('the save check refuses a record the caller cannot read and accepts a readable one', async () => {
    const bad = await entry.api.call('post', recPath('meetings'), {
      data: { meeting_date: '2026-02-06', title: `${TAG} bad link`, [CODE]: e5 },
    });
    expect(bad.status, JSON.stringify(bad.body)).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(bad.body)).toContain('unknown record');

    const good = await entry.api.call('post', recPath('meetings'), {
      data: { meeting_date: '2026-02-06', title: `${TAG} good link`, [CODE]: e6 },
    });
    expect(good.status, JSON.stringify(good.body)).toBe(201);
    const stored = await db.query(`SELECT data ->> $1 AS v FROM register_records WHERE register_key = 'meetings' AND data ->> 'title' = $2`, [CODE, `${TAG} good link`]);
    expect(stored.rows[0]?.v).toBe(e6);
  });
});

describe('LNK-20: import resolves link cells, nothing is guessed', () => {
  it('a known number resolves; an unknown, ambiguous or unreadable one is link_not_found', async () => {
    const dl = await downloadTemplate(entry.api, 'TPL-MEETINGS');
    expect(dl.status).toBe(200);
    const headers = (await load(dl.buffer)).getWorksheet('Data')!.getRow(1).values as string[];
    expect(headers).toContain(LABEL);

    const up = await uploadFile(
      entry.api,
      await fillTemplate(dl.buffer, [
        { Date: day('2026-02-03'), Title: `${TAG} unknown`, [LABEL]: `NOPE-${TAG}` },
        { Date: day('2026-02-04'), Title: `${TAG} ambiguous`, [LABEL]: N2 },
        { Date: day('2026-02-05'), Title: `${TAG} unreadable`, [LABEL]: N5 },
        { Date: day('2026-02-06'), Title: `${TAG} known`, [LABEL]: N1 },
      ]),
    );
    expect(up.status, JSON.stringify(up.body)).toBe(202);
    expect(up.body.counts).toMatchObject({ create: 1, error: 3 });

    const rows = (await entry.api.call('get', `/import-batches/${up.body.id}/rows`)).body.items as {
      errors: { field: string; code: string }[];
      diff: Record<string, { old: unknown; new: unknown }>;
    }[];
    const refused = rows.filter((r) => (r.errors ?? []).some((e) => e.code === 'link_not_found'));
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(r.errors[0]).toMatchObject({ field: CODE, code: 'link_not_found' });

    const ok = rows.find((r) => (r.errors ?? []).length === 0);
    expect(ok, JSON.stringify(rows)).toBeDefined();
    expect(ok!.diff[CODE]).toMatchObject({ old: null, new: e6 });
  });
});
