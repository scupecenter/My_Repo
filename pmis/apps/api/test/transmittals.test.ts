import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** Migration 2350: the Document Transmittals register. Off by default (Settings > Registers switches it on); the register framework runs records, levels and audit. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { subject: 'Test transmittal', direction: 'Outgoing', sent_date: '2026-01-10', status: 'Sent' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`UPDATE register_definitions SET enabled = true WHERE register_key = 'transmittals'`);
  t = await team(app, db, 'transmittals', 'transmittals', 5);
});
afterAll(async () => {
  await db.query(`UPDATE register_definitions SET enabled = false WHERE register_key = 'transmittals'`);
  await db.end();
});

describe('transmittals register', () => {
  it('is off by default and absent from the register list until it is switched on', async () => {
    await db.query(`UPDATE register_definitions SET enabled = false WHERE register_key = 'transmittals'`);
    const api = await loggedIn(app, await makeAdmin(db));
    const off = await api.call('get', '/registers');
    expect((off.body.items as { register_key: string }[]).some((r) => r.register_key === 'transmittals')).toBe(false);
    await db.query(`UPDATE register_definitions SET enabled = true WHERE register_key = 'transmittals'`);
    const on = await api.call('get', '/registers');
    const def = (on.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'transmittals');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['transmittal_no', 'subject', 'direction', 'status', 'reply_due_date', 'reply_date']));
  });

  it('has its template, lists, declared links, no seeded radar entry (the radar accepts only enabled registers), no matrix holder and a data-reset part', async () => {
    expect((await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-TRANSMITTALS' AND register_key = 'transmittals'`)).rowCount).toBe(1);
    const codes = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'TransmittalStatus' ORDER BY sort_order`);
    expect(codes.rows.map((r) => r.code)).toEqual(['Sent', 'Received', 'Approved', 'Rejected']);
    const links = await db.query(`SELECT field_code, enforce FROM register_links WHERE register_key = 'transmittals' ORDER BY field_code`);
    expect(links.rows.map((r) => r.field_code)).toEqual(expect.arrayContaining(['issue_record_id', 'deliverable_record_id', 'as_built_record_id']));
    expect(links.rows.every((r) => r.enforce === false)).toBe(true);
    const radar = await db.query(`SELECT value #> '{registers,transmittals}' AS e FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0].e).toBeNull();
    expect((await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'transmittals' AND region_id IS NULL`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'transmittals'`)).rowCount).toBe(1);
  });

  it('runs entry to approval once switched on', async () => {
    await db.query(`UPDATE register_definitions SET enabled = true WHERE register_key = 'transmittals'`);
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('numbers each new transmittal TR-<year>-nnnn from the start and refuses a typed number', async () => {
    await db.query(`UPDATE register_definitions SET enabled = true WHERE register_key = 'transmittals'`);
    const year = new Date().getFullYear();
    const a = await createRec(t, OK);
    const b = await createRec(t, OK);
    expect(a.data.transmittal_no).toMatch(new RegExp(`^TR-${year}-\\d{4}$`));
    expect(Number(b.data.transmittal_no.slice(-4))).toBe(Number(a.data.transmittal_no.slice(-4)) + 1);
    const typed = await t.entry.api.call('post', recPath('transmittals'), { site_id: t.site.id, data: { ...OK, transmittal_no: 'X-1' } });
    expect(typed.status).toBe(422);
  });

  it('refuses a caller without the module grant', async () => {
    await db.query(`UPDATE register_definitions SET enabled = true WHERE register_key = 'transmittals'`);
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('transmittals'))).status).toBe(403);
  });
});
