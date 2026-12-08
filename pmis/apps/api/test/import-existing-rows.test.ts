import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GECOL, approveAll, createRec, type Team } from './reg-helpers';
import { tplTeam, downloadTemplate, fillTemplate, uploadFile } from './tpl-helpers';
import { makeSite, plainAdmin } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';
import { startApp, superDb } from './helpers';

/**
 * Migration 4231 (DAY1-8): what an upload does with a row that matches an existing record (setting imports.existing_rows, default `update`).
 * skip / update / create, per default and per register, through the settings door (reason, If-Match, audit); a per-row override through
 * POST /import-batches/:id/rows/:rowId/action (imp_set_row_action), audited, always reversible; the skipped rows stay listed (counts.skipped).
 */
let app: NestExpressApplication;
let db: PgClient;

const R = 5;
const H = { site: 'Site ID', pr: 'GECOL PR No.', req: 'GECOL Request Date' } as const;
let gecolParty = '';
const GECOL_UNIT = `TPL4231 GECOL Unit ${process.pid}-${Date.now()}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  gecolParty = await partyWithContract(db, { name: GECOL_UNIT, type: 'gecol', scopes: ['GECOL'] });
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770142)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770142)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const q = <T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> => db.query(sql, params).then((r) => r.rows as T[]);
const rowsOf = async (api: Team['entry']['api'], id: string): Promise<Record<string, any>[]> => {
  const res = await api.call('get', `/import-batches/${id}/rows`);
  expect(res.status).toBe(200);
  return res.body.items;
};

async function approved(t: Team, site: { id: string }, extra: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const c = await createRec(t, { ...GECOL, ...extra }, { site_id: site.id, external_party_id: gecolParty });
  return approveAll(t, c.id, c.version);
}

describe('existing rows of an upload: skip / update / create', () => {
  it('default is update, the door takes a reason and a version, and skip stages the row as a listed duplicate_skipped error row', async () => {
    const t = await tplTeam(app, db, 'gecol', 'gecol', R);
    const admin = await plainAdmin(app, db);
    const restore = async (): Promise<void> => {
      const cur = await admin.api.call('get', '/settings/existing-rows');
      if (cur.body.default !== 'update' || Object.keys(cur.body.registers).length) {
        expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'test restore', default: 'update', registers: {} }, { 'If-Match': `"${cur.body.version}"` })).status).toBe(200);
      }
    };
    await restore();
    const get = await admin.api.call('get', '/settings/existing-rows');
    expect(get.status).toBe(200);
    expect(get.body).toMatchObject({ default: 'update', registers: {}, can_edit: true });
    // a register that does not exist is refused; a caller without the right may read but not write
    const v0 = get.body.version;
    expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'bad key', default: 'update', registers: { no_such_register: 'skip' } }, { 'If-Match': `"${v0}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'x', default: 'skip', registers: {} }, { 'If-Match': `"${v0}"` })).status).toBe(422);
    expect((await t.entry.api.call('put', '/settings/existing-rows', { reason: 'no right', default: 'skip', registers: {} }, { 'If-Match': `"${v0}"` })).status).toBe(403);
    try {
      // an approved record of the site exists; a file row of the same site matches it
      const site = await makeSite(db, R, { prefix: 'TPL' });
      await db.query(`UPDATE sites SET scope_gecol_power = 'yes' WHERE id = $1`, [site.id]);
      await approved(t, site, { pr_no: 'GP-A', request_date: '2026-01-05' });
      const dl = await downloadTemplate(t.entry.api, 'TPL-GECOL');
      const filled = await fillTemplate(dl.buffer, [{ [H.site]: site.code, [H.pr]: 'GP-B', [H.req]: '2026-01-08' }]);

      // update (the default): the row updates the record, with the per-field diff
      const up = await uploadFile(t.entry.api, filled, 'upd.xlsx');
      expect(up.status).toBe(202);
      const ru = (await rowsOf(t.entry.api, up.body.id))[0];
      expect(ru!.action).toBe('update');
      expect(ru!.diff.pr_no).toMatchObject({ old: 'GP-A', new: 'GP-B' });

      // skip: the row is set aside, listed with its code and its cells, never staged for approval
      expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'skip duplicates', default: 'skip', registers: {} }, { 'If-Match': `"${(await admin.api.call('get', '/settings/existing-rows')).body.version}"` })).status).toBe(200);
      expect((await q(`SELECT 1 FROM audit_log WHERE action = 'imp_existing_policy_update'`)).length).toBeGreaterThan(0);
      const sk = await uploadFile(t.entry.api, filled, 'skip.xlsx');
      expect(sk.status).toBe(202);
      expect(sk.body.counts).toMatchObject({ error: 1, skipped: 1 });
      const rs = (await rowsOf(t.entry.api, sk.body.id))[0];
      expect(rs!.action).toBe('error');
      expect(rs!.errors[0]).toMatchObject({ code: 'duplicate_skipped' });

      // create: a new record is staged, the key gets the " (2)" suffix, the diff is a creation (old null)
      expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'create copies', default: 'create', registers: {} }, { 'If-Match': `"${(await admin.api.call('get', '/settings/existing-rows')).body.version}"` })).status).toBe(200);
      const cr = await uploadFile(t.entry.api, filled, 'create.xlsx');
      expect(cr.status).toBe(202);
      const rc = (await rowsOf(t.entry.api, cr.body.id))[0];
      expect(rc!.action).toBe('create');
      expect(rc!.diff.pr_no).toMatchObject({ old: null, new: 'GP-B' });
      expect(String(rc!.key)).toContain(' (2)');

      // a per-register override wins over the default
      expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'per register', default: 'update', registers: { gecol: 'skip' } }, { 'If-Match': `"${(await admin.api.call('get', '/settings/existing-rows')).body.version}"` })).status).toBe(200);
      const pr = await uploadFile(t.entry.api, filled, 'perreg.xlsx');
      expect((await rowsOf(t.entry.api, pr.body.id))[0].errors[0]).toMatchObject({ code: 'duplicate_skipped' });
    } finally {
      await restore();
    }
  });

  it('a per-row override switches update <-> skip <-> create with a reason, audited, and restores what it changed', async () => {
    const t = await tplTeam(app, db, 'gecol', 'gecol', R);
    const site = await makeSite(db, R, { prefix: 'TPL' });
    await db.query(`UPDATE sites SET scope_gecol_power = 'yes' WHERE id = $1`, [site.id]);
    await approved(t, site, { pr_no: 'GP-C', request_date: '2026-01-05' });
    const dl = await downloadTemplate(t.entry.api, 'TPL-GECOL');
    const filled = await fillTemplate(dl.buffer, [{ [H.site]: site.code, [H.pr]: 'GP-D', [H.req]: '2026-01-08' }]);
    const up = await uploadFile(t.entry.api, filled, 'row.xlsx');
    expect(up.status).toBe(202);
    const row = (await rowsOf(t.entry.api, up.body.id))[0];
    expect(row.action).toBe('update');

    // a reason is required, an unknown action is refused
    expect((await t.entry.api.call('post', `/import-batches/${up.body.id}/rows/${row.id}/action`, { action: 'skip', reason: 'x' })).status).toBe(422);
    expect((await t.entry.api.call('post', `/import-batches/${up.body.id}/rows/${row.id}/action`, { action: 'delete', reason: 'not valid' })).status).toBe(422);

    // update -> skip: the row is set aside and counted
    const sk = await t.entry.api.call('post', `/import-batches/${up.body.id}/rows/${row.id}/action`, { action: 'skip', reason: 'keep the record as is' });
    expect(sk.status).toBe(200);
    expect(sk.body).toMatchObject({ c_skipped: 1 });
    const rs = (await rowsOf(t.entry.api, up.body.id))[0];
    expect(rs!.action).toBe('error');
    expect(rs!.errors[0]).toMatchObject({ code: 'duplicate_skipped' });
    expect(rs.policy_override).toBe('skip');

    // skip -> create: a new record with the suffixed key, the diff rebuilt as a creation
    const cr = await t.entry.api.call('post', `/import-batches/${up.body.id}/rows/${row.id}/action`, { action: 'create', reason: 'add it as a new record' });
    expect(cr.status).toBe(200);
    const rc = (await rowsOf(t.entry.api, up.body.id))[0];
    expect(rc!.action).toBe('create');
    expect(rc!.diff.pr_no).toMatchObject({ old: null, new: 'GP-D' });
    expect(String(rc!.key)).toContain(' (2)');
    expect(rc.policy_override).toBe('create');

    // create -> update: everything the override changed is restored
    const back = await t.entry.api.call('post', `/import-batches/${up.body.id}/rows/${row.id}/action`, { action: 'update', reason: 'update the record after all' });
    expect(back.status).toBe(200);
    const rb = (await rowsOf(t.entry.api, up.body.id))[0];
    expect(rb.action).toBe('update');
    expect(rb.diff.pr_no).toMatchObject({ old: 'GP-C', new: 'GP-D' });
    expect(String(rb.key)).not.toContain(' (2)');
    expect(rb.policy_override ?? null).toBeNull();
    expect((await q(`SELECT 1 FROM audit_log WHERE action = 'imp_row_action' AND entity_id = $1`, [row.id])).length).toBe(3);
  });

  it('the choice made for one upload wins over the register mode and the global default, in the request and in the background; without it the register, then the default, apply', async () => {
    const t = await tplTeam(app, db, 'gecol', 'gecol', R);
    const admin = await plainAdmin(app, db);
    const putPolicy = async (dflt: string, registers: Record<string, string>): Promise<void> => {
      const cur = await admin.api.call('get', '/settings/existing-rows');
      if (cur.body.default === dflt && JSON.stringify(cur.body.registers) === JSON.stringify(registers)) return;
      expect((await admin.api.call('put', '/settings/existing-rows', { reason: 'per upload test', default: dflt, registers }, { 'If-Match': `"${cur.body.version}"` })).status).toBe(200);
    };
    const asyncRows = (await q<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'imports.async_rows'`))[0]!.value;
    try {
      const site = await makeSite(db, R, { prefix: 'TPL' });
      await db.query(`UPDATE sites SET scope_gecol_power = 'yes' WHERE id = $1`, [site.id]);
      await approved(t, site, { pr_no: 'GP-E', request_date: '2026-01-05' });
      const dl = await downloadTemplate(t.entry.api, 'TPL-GECOL');
      const filled = await fillTemplate(dl.buffer, [{ [H.site]: site.code, [H.pr]: 'GP-F', [H.req]: '2026-01-08' }]);
      const actionOf = async (fields: Record<string, string>): Promise<{ action: string; code?: string }> => {
        const up = await uploadFile(t.entry.api, filled, 'pick.xlsx', fields);
        expect(up.status).toBe(202);
        const r = (await rowsOf(t.entry.api, up.body.id))[0];
        return { action: r.action, code: r.errors?.[0]?.code };
      };

      // global default skip: no choice -> skip; the upload's own choice update wins
      await putPolicy('skip', {});
      expect(await actionOf({})).toMatchObject({ action: 'error', code: 'duplicate_skipped' });
      expect(await actionOf({ existing_rows: 'update' })).toMatchObject({ action: 'update' });
      expect(await actionOf({ existing_rows: 'create' })).toMatchObject({ action: 'create' });
      // the register's mode beats the default when the upload makes no choice; the upload's choice beats the register's
      await putPolicy('update', { gecol: 'skip' });
      expect(await actionOf({})).toMatchObject({ action: 'error', code: 'duplicate_skipped' });
      expect(await actionOf({ existing_rows: 'update' })).toMatchObject({ action: 'update' });
      // global default update, the upload asks for skip
      await putPolicy('update', {});
      expect(await actionOf({})).toMatchObject({ action: 'update' });
      expect(await actionOf({ existing_rows: 'skip' })).toMatchObject({ action: 'error', code: 'duplicate_skipped' });
      // the choice does not stay behind for the next upload
      expect(await actionOf({})).toMatchObject({ action: 'update' });
      // a value that is not a mode is refused
      expect((await uploadFile(t.entry.api, filled, 'bad.xlsx', { existing_rows: 'replace' })).status).toBe(422);

      // in the background: a file above 4 x imports.async_rows rows is staged by steps, each step with the upload's choice
      await db.query(`UPDATE settings SET value = to_jsonb(1::int) WHERE key = 'imports.async_rows'`);
      const sites = [site];
      for (let i = 0; i < 5; i++) {
        const x = await makeSite(db, R, { prefix: 'TPL' });
        await db.query(`UPDATE sites SET scope_gecol_power = 'yes' WHERE id = $1`, [x.id]);
        await approved(t, x, { pr_no: `GP-B${i}`, request_date: '2026-01-05' });
        sites.push(x);
      }
      const big = await fillTemplate(dl.buffer, sites.map((x, i) => ({ [H.site]: x.code, [H.pr]: `GP-N${i}`, [H.req]: '2026-01-08' })));
      const background = async (fields: Record<string, string>, name: string): Promise<Record<string, any>[]> => {
        const up = await uploadFile(t.entry.api, big, name, fields);
        expect(up.status).toBe(202);
        expect(up.body.upload_id).toBeTruthy();
        let batchId = '';
        for (let i = 0; i < 240 && !batchId; i++) {
          const st = await t.entry.api.call('get', `/import-batches/${up.body.upload_id}`);
          expect(st.status).toBe(200);
          if (st.body.status !== 'parsing') batchId = st.body.parts?.[0]?.id ?? st.body.id;
          else await new Promise((r) => setTimeout(r, 250));
        }
        expect(batchId).not.toBe('');
        return rowsOf(t.entry.api, batchId);
      };
      await putPolicy('update', {});
      const dflt = await background({}, 'bg-default.xlsx');
      expect(dflt.length).toBe(sites.length);
      expect(dflt.every((r) => r.action === 'update')).toBe(true);
      const skipped = await background({ existing_rows: 'skip' }, 'bg-skip.xlsx');
      expect(skipped.every((r) => r.action === 'error' && r.errors[0].code === 'duplicate_skipped')).toBe(true);
      const created = await background({ existing_rows: 'create' }, 'bg-create.xlsx');
      expect(created.every((r) => r.action === 'create')).toBe(true);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'imports.async_rows'`, [JSON.stringify(asyncRows)]);
      const cur = await admin.api.call('get', '/settings/existing-rows');
      await admin.api.call('put', '/settings/existing-rows', { reason: 'test restore', default: 'update', registers: {} }, { 'If-Match': `"${cur.body.version}"` });
    }
  });
});
