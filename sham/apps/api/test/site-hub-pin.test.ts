import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';
import { PLC_TELECOM_TEMPLATE } from '../src/pmo-path/plc-core';

/**
 * Site Hub project pin storage door (migration 12416, contract 0.15.12416, carrier #1156):
 * approving a PLC project copy stores the Site Hub definition pinned at submit, read
 * server-side from the live ui.features site_hub names with its version and fingerprint.
 * Publishing a newer definition changes the live lists only; the project rows keep reading
 * the pinned lists until a re-approval. A list stage that is not a stage of the copy, a
 * stale definition, a non-admin and the creator/submitter are all refused.
 */
const PREFIX = `SHP${randomBytes(3).toString('hex').toUpperCase()}`;
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let reader: Actor;
let projectId: string;
let siteCode: string;
const creator = randomUUID();
const submitter = randomUUID();

const namesV1 = [
  { key: 'hub', en: 'Pinned Hub', ar: 'مركز مثبت' },
  { key: 'cw', en: 'Pinned CW', ar: 'مدني مثبت' },
];
const namesV2 = [
  { key: 'hub', en: 'Renamed Hub', ar: 'مركز جديد' },
  { key: 'cw', en: 'Renamed CW', ar: 'مدني جديد' },
];

const approveBody = (over: Record<string, unknown> = {}) => ({
  project_id: projectId,
  created_by: creator,
  template: {
    code: 'telecom_default',
    version: 1,
    status: 'published',
    stages: PLC_TELECOM_TEMPLATE.map((s) => ({ ...s })),
  },
  customisation: {
    before_approval: true,
    explicitly_permitted: true,
    adds_optional: [],
    disables_optional: [],
    reorders: false,
    removes_mandatory: [],
    quorum: 2,
    quorum_floor: 2,
    tolerance_cap: 10,
    tolerance_floor: 5,
    governance_floor_breached: false,
  },
  material_reasons: {},
  settings: [
    {
      category: 'stage_gate_milestone_mandatory',
      values: [{ level: 'system', source: 'system default', value: true, locked: true }],
    },
  ],
  submitted_by: submitter,
  submitted_at: '2026-12-20T10:00:00Z',
  reason: 'approve the PLC project copy',
  ...over,
});

beforeAll(async () => {
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { regions: [1] });
  // a project is created as a draft; activation is the separate step after it
  const proj = await db.query(
    'INSERT INTO projects (code, name_en, status) VALUES ($1, $2, $3) RETURNING id',
    [`${PREFIX}-P1`, 'Site Hub pin project', 'draft'],
  );
  projectId = proj.rows[0].id as string;
  // Activation contract (12085): the general edit cannot activate, so the
  // fixture activates through the same flag the activation decision sets.
  await db.query(`SELECT set_config('app.project_activation', '1', false)`);
  await db.query("UPDATE projects SET status = 'active', is_active = true WHERE id = $1", [projectId]);
  await db.query(`SELECT set_config('app.project_activation', '', false)`);
  const site = await makeSite(db, 1, { prefix: PREFIX });
  siteCode = site.code;
  await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projectId, site.id]);
  // The pin reads through the existing project scope (pmo_can_view_project): the reader is a
  // member of the portfolio that holds the project, as a project reader is in production.
  const portfolio = await db.query(
    'INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, $2) RETURNING id',
    [`${PREFIX}-PF`, 'Site Hub pin portfolio'],
  );
  // ALL takes every project (9890 trigger), so the fixture moves the
  // project into its own portfolio instead of inserting a second row.
  await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2)
    ON CONFLICT (project_id) DO UPDATE SET portfolio_id = EXCLUDED.portfolio_id`,
    [portfolio.rows[0].id, projectId]);
  await db.query("INSERT INTO pmo_portfolio_members (portfolio_id, user_id, level) VALUES ($1, $2, 'delivery')",
    [portfolio.rows[0].id, reader.user.id]);
}, 600_000);
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

describe('POST /pmo/plc/project-copy/approve: the stored Site Hub pin (12416)', () => {
  it('approval stores definition, version and fingerprint read server-side; rows read the pin', async () => {
    const put = await putUiFeatures(admin, { sections: { site_hub: { names: namesV1 } }, reason: 'pin definition v1' });
    expect(put.status).toBe(200);
    const version = put.body.version as number;

    const res = await admin.api.call('post', '/pmo/plc/project-copy/approve', approveBody());
    expect(res.status).toBe(200);
    expect(res.body.approved).toBe(true);
    expect(res.body.activated).toBe(false);
    expect(res.body.site_hub_pin.definition_version).toBe(version);
    expect(res.body.site_hub_pin.lists).toEqual(namesV1);
    expect(res.body.site_hub_pin.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.stored_pin.site_hub_pin).toEqual(res.body.site_hub_pin);
    expect(res.body.stored_pin.approved_by).toBe(admin.user.id);

    const stored = await db.query(
      'SELECT definition_version, lists, pin_fingerprint, stage_codes FROM plc_project_site_hub_pins WHERE project_id = $1',
      [projectId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0].definition_version).toBe(version);
    expect(stored.rows[0].lists).toEqual(namesV1);
    expect(stored.rows[0].stage_codes).toContain('execution_integration');

    const rows = await reader.api.call('get', `/site-master/master/rows?project_id=${projectId}&site_code=${siteCode}`);
    expect(rows.status).toBe(200);
    expect(rows.body.site_hub_pin.lists).toEqual(namesV1);
    expect(rows.body.site_hub_pin.definition_version).toBe(version);
    expect(rows.body.rows.map((r: { site_code: string }) => r.site_code)).toEqual([siteCode]);
  });

  it('publishing a newer definition never changes the pinned project; re-approval replaces the pin', async () => {
    const put = await putUiFeatures(admin, { sections: { site_hub: { names: namesV2 } }, reason: 'publish definition v2' });
    expect(put.status).toBe(200);

    const rows = await reader.api.call('get', `/site-master/master/rows?project_id=${projectId}&site_code=${siteCode}`);
    expect(rows.status).toBe(200);
    expect(rows.body.site_hub_pin.lists).toEqual(namesV1);

    const res = await admin.api.call('post', '/pmo/plc/project-copy/approve', approveBody({ reason: 're-approve on the newer definition' }));
    expect(res.status).toBe(200);
    expect(res.body.site_hub_pin.lists).toEqual(namesV2);
    expect(res.body.stored_pin.row_version).toBe(2);

    const rows2 = await reader.api.call('get', `/site-master/master/rows?project_id=${projectId}&site_code=${siteCode}`);
    expect(rows2.body.site_hub_pin.lists).toEqual(namesV2);
  });

  it('the creator cannot approve, and a reader without admin.settings edit cannot approve', async () => {
    const self = await admin.api.call('post', '/pmo/plc/project-copy/approve', approveBody({ created_by: admin.user.id }));
    expect(self.status).toBe(422);
    const noRight = await reader.api.call('post', '/pmo/plc/project-copy/approve', approveBody());
    expect(noRight.status).toBe(403);
  });

  it('the storage door refuses a stage that is not a stage of the copy and a stale definition', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      // A definition carrying a stage identifier (slice 1 shape), written directly so this
      // door check does not depend on the settings validator of the carrier it lands in.
      const staged = [
        { key: 'hub', en: 'Staged Hub', ar: 'مركز مرحلي' },
        { key: 'cw', en: 'Staged CW', ar: 'مدني مرحلي', stage_code: 'no_such_stage' },
      ];
      const cur = await db.query("SELECT value FROM settings WHERE key = 'ui.features'");
      const value = cur.rows[0].value as { version: number; sections: Record<string, unknown> };
      const version = value.version + 1;
      await db.query("UPDATE settings SET value = $1::jsonb WHERE key = 'ui.features'", [
        JSON.stringify({ ...value, version, sections: { ...value.sections, site_hub: { names: staged } } }),
      ]);
      const fingerprint = 'a'.repeat(64);
      await db.query('SAVEPOINT pin_stage');
      await expect(db.query(
        'SELECT plc_site_hub_pin_approve($1::uuid, $2, 1, $3, $4::text[], $5, $6::jsonb, $7, $8)',
        [projectId, 'telecom_default', fingerprint, ['intake_feasibility'], version, JSON.stringify(staged), fingerprint, 'stage refusal'],
      )).rejects.toThrow(/not a stage of this project copy/);
      await db.query('ROLLBACK TO SAVEPOINT pin_stage');
      await expect(db.query(
        'SELECT plc_site_hub_pin_approve($1::uuid, $2, 1, $3, $4::text[], $5, $6::jsonb, $7, $8)',
        [projectId, 'telecom_default', fingerprint, ['no_such_stage'], version - 1, JSON.stringify(staged), fingerprint, 'stale refusal'],
      )).rejects.toThrow(/precondition_failed|changed since the preview/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('rows without project_id carry no pin, and a project outside membership answers 404', async () => {
    const plain = await reader.api.call('get', `/site-master/master/rows?site_code=${siteCode}`);
    expect(plain.status).toBe(200);
    expect(plain.body.site_hub_pin).toBeUndefined();
    const unknown = await reader.api.call('get', `/site-master/master/rows?project_id=${randomUUID()}`);
    expect(unknown.status).toBe(404);
  });
});
