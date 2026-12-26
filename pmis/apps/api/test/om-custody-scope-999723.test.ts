import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CUSTODY_SURFACES, dimensionCode } from '../src/common/custody-scope';
import { AI_ACTION_REGISTRY } from '../src/ai/ai-actions.rules';
import { beginAs, startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';

/**
 * O&M 4/8 (migration 999723): shared-register dimensions (owning_unit / work_type / cost_class /
 * parent_work_order_id) on the one register_records table, and ONE custody scope applied to every
 * platform surface. Negative cases: while custody is enforced, an actor of unit B reads nothing of
 * unit A — not the record, not its notification, search entry, audit row, automation subject,
 * integration reference or AI citation — and totals built on the same clause cannot leak either.
 */
const sql = readFileSync(resolve(__dirname, '../prisma/migrations/999723_om_register_dimensions/migration.sql'), 'utf8');
const mirror = readFileSync(resolve(__dirname, '../../../db/sql/999723_om_register_dimensions.sql'), 'utf8');
const TAG = randomBytes(3).toString('hex').toUpperCase();
const UNIT_A = `OMA${TAG}`;
const UNIT_B = `OMB${TAG}`;

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let userA: Actor;
let userB: Actor;
let siteId: string;
let parentWo: string;
let childWo: string;
let recordA: string;
let recordB: string;
let sharedRecord: string;

async function setCustody(enabled: boolean, enforce = true): Promise<void> {
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('om.custody_scope', $1::jsonb, 'custody scope test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify({ enabled, enforce, user_units: {} })]);
}

/** Run reads as sham_app inside a verified context for `userId` (the RLS-governed path every service uses). */
async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE sham_app');
    const out = await fn();
    await db.query('COMMIT');
    return out;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

async function countAs(userId: string, query: string, params: unknown[]): Promise<number> {
  return asUser(userId, async () => Number((await db.query(query, params)).rows[0].n));
}

/**
 * Count on a door-only surface table: SELECT is granted inside the transaction only (rolled back with it),
 * so the count proves the custody policy itself hides the row, not merely a missing grant.
 */
async function countSurfaceAs(userId: string, table: string, query: string, params: unknown[]): Promise<number> {
  await db.query('BEGIN');
  try {
    await db.query(`GRANT SELECT ON public.${table} TO sham_app`);
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE sham_app');
    const n = Number((await db.query(query, params)).rows[0].n);
    await db.query('ROLLBACK');
    return n;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  userA = await actor(app, db, { regions: null, modules: null });
  userB = await actor(app, db, { regions: null, modules: null });
  for (const [code, user] of [[UNIT_A, userA], [UNIT_B, userB]] as const) {
    const dept = (await db.query('INSERT INTO departments (code, name_en) VALUES ($1, $1) RETURNING id', [code])).rows[0];
    await db.query('UPDATE users SET department_id = $1 WHERE id = $2', [dept.id, user.user.id]);
  }
  siteId = (await makeSite(db, 5, { prefix: `OMC${TAG}` })).id;

  const insert = async (registerKey: string, recordType: string | null, data: Record<string, unknown>, createdBy: string) =>
    (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, state, is_current, data, created_by)
       VALUES (gen_random_uuid(), 1, $1, $2, $3, 5, false, 'approved', true, $4::jsonb, $5) RETURNING id, entity_id, owning_unit, work_type, cost_class, parent_work_order_id`,
      [registerKey, recordType, siteId, JSON.stringify(data), createdBy])).rows[0];

  // Parent work order of unit A; the child names it in data and must be derived into the column.
  const parent = await insert('corrective_work_orders', null,
    { wo_no: `OMC-${TAG}-P`, owning_unit: UNIT_A, work_type: 'corrective', cost_class: 'opex' }, userA.user.id);
  parentWo = parent.entity_id;
  expect(parent.owning_unit).toBe(UNIT_A.toLowerCase());
  expect(parent.work_type).toBe('corrective');
  expect(parent.cost_class).toBe('opex');

  const child = await insert('corrective_work_orders', null,
    { wo_no: `OMC-${TAG}-C`, owning_unit: UNIT_A, parent_work_order_id: parentWo }, userA.user.id);
  childWo = child.entity_id;
  recordA = child.id;
  expect(child.parent_work_order_id).toBe(parentWo);
  expect(child.work_type).toBe('corrective');

  const b = await insert('corrective_work_orders', null,
    { wo_no: `OMC-${TAG}-B`, owning_unit: UNIT_B, cost_class: 'capex' }, userB.user.id);
  recordB = b.id;

  // No unit anywhere: shared, and created by the admin (no department) so nothing is derived.
  const shared = await insert('quality', 'snag', { code: `OMC-${TAG}-S` }, admin.user.id);
  sharedRecord = shared.id;
  expect(shared.owning_unit).toBeNull();

  // One custody-carrying row per platform surface, all owned by / pointing at unit A.
  await db.query(
    `INSERT INTO notifications (user_id, channel, kind, title, region_id, owning_unit)
     VALUES ($1, 'in_app', 'assigned', $2, 5, $3)`,
    [userB.user.id, `OMC-${TAG} notice`, UNIT_A.toLowerCase()]);
  const corpus = (await db.query('SELECT key FROM search_corpora ORDER BY key LIMIT 1')).rows[0]?.key;
  if (corpus) {
    await db.query(
      `INSERT INTO search_index_entries (corpus_key, entity_id, title, href, region_id, body, norm_text)
       VALUES ($1, $2, $3, '/registers/corrective_work_orders', 5, $3, $3) ON CONFLICT DO NOTHING`,
      [corpus, childWo, `OMC-${TAG} search`]);
  }
  await db.query(
    `INSERT INTO audit_log (action, entity_type, entity_id, actor_id) VALUES ('update', 'register_record', $1, $2)`,
    [childWo, userA.user.id]);
  await db.query(
    `INSERT INTO automation_event_outbox (dedupe_key, source, event, subject, status)
     VALUES ($1, 'om_custody_test', 'record.updated', $2::jsonb, 'pending') ON CONFLICT DO NOTHING`,
    [`omc-${TAG}`, JSON.stringify({ entity_id: childWo })]);
  const link = (await db.query(
    `INSERT INTO integration_links (code, label, channel) VALUES ($1, $1, 'webhook')
     ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label RETURNING id`, [`omc-${TAG.toLowerCase()}`])).rows[0];
  await db.query(
    `INSERT INTO integration_record_refs (record_id, register_key, link_id, external_ref)
     VALUES ($1, 'corrective_work_orders', $2, $3) ON CONFLICT DO NOTHING`,
    [recordA, link.id, `OMC-${TAG}-EXT`]);
  await db.query(
    `INSERT INTO alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, created_by, updated_by, owning_unit)
     VALUES ($1, 'weekly_status_missing', '{}'::jsonb, '{"type":"system_admin"}'::jsonb, $2, $2, $2, $2, $3, $3, $4)
     ON CONFLICT (code) DO NOTHING`,
    [`omc-${TAG.toLowerCase()}`, `OMC-${TAG} rule`, userA.user.id, UNIT_A.toLowerCase()]);
  const rule = (await db.query(
    `INSERT INTO alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, created_by, updated_by, owning_unit)
     VALUES ($1, 'record_idle', '{"register_key":"corrective_work_orders","state":"entry","days":1}'::jsonb,
             '{"type":"system_admin"}'::jsonb, $2, $2, $2, $2, $3, $3, $4)
     ON CONFLICT (code) DO UPDATE SET owning_unit = EXCLUDED.owning_unit RETURNING id`,
    [`omc-${TAG.toLowerCase()}`, `OMC-${TAG} rule`, userA.user.id, UNIT_A.toLowerCase()])).rows[0];
  await db.query(
    `INSERT INTO alert_rule_fires (rule_id, period_key, target) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [rule.id, `omc-${TAG}`, childWo]);
  await db.query(
    `INSERT INTO warehouse_items (item_code, item_group, name, owning_unit)
     VALUES ($1, 'TE', $2, $3) ON CONFLICT (item_code) DO UPDATE SET owning_unit = EXCLUDED.owning_unit`,
    [`OMC-${TAG}-SP`, `OMC-${TAG} spare`, UNIT_A.toLowerCase()]);
  await db.query(
    `INSERT INTO register_definitions (register_key, name_en, module_key, record_types, owning_unit)
     VALUES ($1, $2, 'registers', ARRAY['snag'], $3)
     ON CONFLICT (register_key) DO UPDATE SET owning_unit = EXCLUDED.owning_unit`,
    [`omc_${TAG.toLowerCase()}`, `OMC-${TAG} register rules`, UNIT_A.toLowerCase()]);
  await db.query(
    `INSERT INTO ai_semantic_chunks (source_kind, source_id, chunk_seq, content, embedding, source_updated_at)
     VALUES ('document', $1, 0, $2, $3::vector, now()) ON CONFLICT DO NOTHING`,
    [childWo, `OMC-${TAG} chunk`, `[${Array(384).fill(0).join(',')}]`]);
});

afterEach(async () => { await setCustody(false); });
afterAll(async () => { await setCustody(false); await db.end(); await app.close(); });

describe('O&M 4/8 shared dimensions and custody scope (999723)', () => {
  it('the Prisma copy is the same file as the db/sql mirror, and no register is copied', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/CREATE TABLE[^(]*register/i);
    for (const col of ['owning_unit', 'work_type', 'cost_class', 'parent_work_order_id']) {
      expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${col}`);
    }
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    // No guard is dropped or weakened, no tenant column, no parallel register/engine.
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).not.toMatch(/DROP\s+POLICY/i);
    expect(sql).not.toContain('tenant_id');
    // AI stays proposal-only: can_execute is hard false on every registered capability.
    expect(AI_ACTION_REGISTRY.length).toBeGreaterThan(0);
    for (const entry of AI_ACTION_REGISTRY) expect(entry.can_execute).toBe(false);
    expect(sql).toContain('om_apply_custody_scope');
    // Item 35: no stored project_id copy on register_records (derived via site/links in one place),
    // and no parallel custody/governance table is a custody surface (names built, never literal).
    expect(sql).not.toContain('ADD COLUMN IF NOT EXISTS project_id');
    for (const parallel of ['om_custody_' + 'transfers', 'om_governance_' + 'decisions']) {
      expect(sql).not.toContain(parallel);
      expect(CUSTODY_SURFACES.map((x) => x.table)).not.toContain(parallel);
    }
    // No unconditional readable policy: the permissive baseline is custody-scoped like the restrictive one.
    expect(sql).not.toMatch(/USING\s*\(\s*true\s*\)/i);
    expect(sql).toContain('CREATE POLICY om_custody_baseline');
    // Both om.* keys point at their dedicated Settings screen, not a bare registers redirect.
    expect(sql).toContain("'/admin/settings/registers/dimensions'");
    expect(sql).not.toContain("'/settings/registers'");
  });

  it('the API surface registry and the migration name the same tables (zero parallel copies)', () => {
    for (const s of CUSTODY_SURFACES) expect(sql).toContain(`'${s.table}'`);
    const surfaces = new Set(CUSTODY_SURFACES.map((s) => s.surface));
    for (const name of ['registers', 'notifications', 'reports', 'report_center', 'export', 'automation',
      'rules', 'dashboard', 'qr', 'warehouse', 'projects', 'om', 'search', 'audit', 'documents', 'integrations',
      'connect', 'ai_ask']) {
      expect(surfaces.has(name as never)).toBe(true);
    }
    expect(dimensionCode(' OMA1 ')).toBe('oma1');
    expect(dimensionCode('bad code!')).toBeNull();
    expect(dimensionCode(42)).toBeNull();
  });

  it('dimensions are backfilled/derived and the parent must be a real work order, never a cycle', async () => {
    const row = (await db.query(
      'SELECT owning_unit, work_type, cost_class, parent_work_order_id FROM register_records WHERE id = $1', [recordA])).rows[0];
    expect(row).toMatchObject({
      owning_unit: UNIT_A.toLowerCase(), work_type: 'corrective', parent_work_order_id: parentWo,
    });
    // A parent that is not a work order is refused.
    await expect(db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, data, parent_work_order_id)
       VALUES (gen_random_uuid(), 1, 'corrective_work_orders', $1, 5, false, 'entry', '{}'::jsonb,
               (SELECT entity_id FROM register_records WHERE id = $2))`, [siteId, sharedRecord])).rejects.toThrow();
    // Unapproved work type / cost class are refused as explicit columns (approved catalogue only).
    await expect(db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, data, work_type)
       VALUES (gen_random_uuid(), 1, 'corrective_work_orders', $1, 5, false, 'entry', '{}'::jsonb, 'bogus_type')`,
      [siteId])).rejects.toThrow();
    await expect(db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, data, cost_class)
       VALUES (gen_random_uuid(), 1, 'corrective_work_orders', $1, 5, false, 'entry', '{}'::jsonb, 'other')`,
      [siteId])).rejects.toThrow();
    // Closing the cycle parent -> child -> parent is refused.
    await expect(db.query(
      'UPDATE register_records SET parent_work_order_id = $1 WHERE entity_id = $2', [childWo, parentWo])).rejects.toThrow();
  });

  it('off by default and shadow mode narrow nothing', async () => {
    await setCustody(false);
    expect(await countAs(userB.user.id, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordA])).toBe(1);
    await setCustody(true, false);
    expect(await countAs(userB.user.id, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordA])).toBe(1);
  });

  it('negative leak: enforced custody hides unit A from unit B on every surface, totals included', async () => {
    await setCustody(true, true);
    const b = userB.user.id;
    // The record itself, and a count over the same clause (no total leaks the hidden row).
    expect(await countAs(b, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordA])).toBe(0);
    expect(await countAs(b,
      `SELECT count(*)::int AS n FROM register_records
        WHERE register_key = 'corrective_work_orders' AND data ->> 'wo_no' LIKE $1`, [`OMC-${TAG}-%`])).toBe(1); // only B's own
    // Notifications, search, audit, automation subject, integration ref, AI semantic chunk.
    expect(await countSurfaceAs(b, 'notifications', 'SELECT count(*)::int AS n FROM notifications WHERE title = $1', [`OMC-${TAG} notice`])).toBe(0);
    expect(await countSurfaceAs(b, 'search_index_entries', 'SELECT count(*)::int AS n FROM search_index_entries WHERE entity_id = $1', [childWo])).toBe(0);
    expect(await countSurfaceAs(b, 'audit_log', 'SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1', [childWo])).toBe(0);
    expect(await countSurfaceAs(b, 'automation_event_outbox', 'SELECT count(*)::int AS n FROM automation_event_outbox WHERE dedupe_key = $1', [`omc-${TAG}`])).toBe(0);
    expect(await countSurfaceAs(b, 'integration_record_refs', 'SELECT count(*)::int AS n FROM integration_record_refs WHERE external_ref = $1', [`OMC-${TAG}-EXT`])).toBe(0);
    expect(await countSurfaceAs(b, 'ai_semantic_chunks', 'SELECT count(*)::int AS n FROM ai_semantic_chunks WHERE source_id = $1', [childWo])).toBe(0);
    // Rules: the unit-A alert rule and its fire (inheriting the rule's unit) are hidden from unit B.
    expect(await countSurfaceAs(b, 'alert_rules', 'SELECT count(*)::int AS n FROM alert_rules WHERE code = $1', [`omc-${TAG.toLowerCase()}`])).toBe(0);
    expect(await countSurfaceAs(b, 'warehouse_items', 'SELECT count(*)::int AS n FROM warehouse_items WHERE item_code = $1', [`OMC-${TAG}-SP`])).toBe(0);
    expect(await countSurfaceAs(b, 'register_definitions', 'SELECT count(*)::int AS n FROM register_definitions WHERE register_key = $1', [`omc_${TAG.toLowerCase()}`])).toBe(0);
    expect(await countSurfaceAs(userA.user.id, 'warehouse_items', 'SELECT count(*)::int AS n FROM warehouse_items WHERE item_code = $1', [`OMC-${TAG}-SP`])).toBe(1);
    expect(await countSurfaceAs(b, 'alert_rule_fires', 'SELECT count(*)::int AS n FROM alert_rule_fires WHERE period_key = $1', [`omc-${TAG}`])).toBe(0);
    expect(await countSurfaceAs(b, 'alert_rules', 'SELECT count(*)::int AS n FROM alert_rules WHERE code = $1', [`omc-${TAG.toLowerCase()}`])).toBe(0);
    expect(await countSurfaceAs(b, 'warehouse_items', 'SELECT count(*)::int AS n FROM warehouse_items WHERE item_code = $1', [`OMC-${TAG}-SP`])).toBe(0);
    expect(await countSurfaceAs(b, 'register_definitions', 'SELECT count(*)::int AS n FROM register_definitions WHERE register_key = $1', [`omc_${TAG.toLowerCase()}`])).toBe(0);
    expect(await countSurfaceAs(userA.user.id, 'warehouse_items', 'SELECT count(*)::int AS n FROM warehouse_items WHERE item_code = $1', [`OMC-${TAG}-SP`])).toBe(1);
    // The owning unit still sees its own record; the shared record stays visible to both.
    expect(await countAs(userA.user.id, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordA])).toBe(1);
    expect(await countAs(b, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordB])).toBe(1);
    expect(await countAs(b, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [sharedRecord])).toBe(1);
    // A System Admin is exempt (governance reads across units).
    expect(await countAs(admin.user.id, 'SELECT count(*)::int AS n FROM register_records WHERE id = $1', [recordA])).toBe(1);
  });

  it('FORCE RLS and the custody policy are present on EVERY surface table, none skipped for no-RLS', async () => {
    const tables = CUSTODY_SURFACES.map((s) => s.table);
    const rows = (await db.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'om_custody_scope'
                        AND NOT p.polpermissive) AS custody
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`,
      [tables])).rows;
    const present = new Set(rows.map((r: { relname: string }) => r.relname));
    // Every registry table that exists on this installation is covered; a missing one is the only skip.
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.custody, r.relname).toBe(true);
    }
    const applied = (await db.query('SELECT public.om_apply_custody_scope() AS j')).rows[0].j;
    for (const table of present) expect(applied.applied, table).toContain(table);
    for (const skip of applied.skipped as string[]) {
      expect(skip.endsWith(':missing'), skip).toBe(true);
      expect(present.has(skip.slice(0, -':missing'.length)), skip).toBe(false);
    }
    // Idempotent re-run: same applied set, still no no-RLS skip.
    const again = (await db.query('SELECT public.om_apply_custody_scope() AS j')).rows[0].j;
    expect([...again.applied].sort()).toEqual([...applied.applied].sort());
  });
});
