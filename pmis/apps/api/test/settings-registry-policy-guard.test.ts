/**
 * Migration 9944 (plan14 / Master decision 430, items 9639/9640): the settings registry declaration
 * is complete for every setting — owner door, screen, disable_effect and policy_version are always
 * declared and enforced, an explicitly incomplete declaration is refused, and a policy change
 * versions only the next writes (earlier audit snapshots keep their recorded policy version).
 * Touches only its own key (`registry.policy.test`) and deletes that registry row when it
 * finishes; the audit snapshot stays, because audit_log is append-only (DELETE is blocked).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const KEY = 'registry.policy.test';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9944_settings_registry_policy_guard', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9944_settings_registry_policy_guard.sql'), 'utf8');

describe('settings registry policy guard (9944)', () => {
  let db: PgClient;
  beforeAll(async () => { db = await superDb(); }, 300000);
  afterAll(async () => {
    await db.query(`DELETE FROM settings_registry WHERE key = $1`, [KEY]);
    await db.end();
  });

  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
    // The derived disable_effect must never embed the default value: for a sensitive
    // key that would leak the masked default into the registry read (9642 masking).
    expect(mig).not.toContain('default_value::text');
    expect(mig).not.toContain('p_default::text');
  });

  it('the register door keeps the 9654 widening for uppercase key segments', () => {
    // 9944 copied the pre-9654 door body once; the widened shape must stay, or live keys
    // such as forms.blank_rows.DN are refused at registration.
    expect(mig).toContain("'^[a-z][A-Za-z0-9._-]*$'");
    expect(mig).toContain('key starts with a lowercase letter, then letters, digits, . - and _, 128 characters at most.');
    expect(mig).not.toContain("'^[a-z][a-z0-9._-]*$'");
    expect(mig).not.toContain('key is lowercase letters, digits, . - and _, 128 characters at most.');
    const shape = /^[a-z][A-Za-z0-9._-]*$/;
    expect(shape.test('forms.blank_rows.DN')).toBe(true);
    expect(shape.test('forms.blank_rows.PAC')).toBe(true);
    expect(shape.test('Policy_guard.blank_rows.DN')).toBe(false);
  });

  it('every registered setting declares owner door, screen, disable effect and policy version', async () => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE owner_door IS NULL OR btrim(owner_door) = '')::int AS no_owner,
              count(*) FILTER (WHERE screen IS NULL OR btrim(screen) = '')::int AS no_screen,
              count(*) FILTER (WHERE disable_effect IS NULL OR btrim(disable_effect) = '')::int AS no_effect,
              count(*) FILTER (WHERE policy_version IS NULL OR policy_version < 1)::int AS no_version
         FROM settings_registry`);
    expect(rows[0].total).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ no_owner: 0, no_screen: 0, no_effect: 0, no_version: 0 });
    const cols = await db.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_name = 'settings_registry'
          AND column_name IN ('owner_door', 'screen', 'disable_effect', 'policy_version')`);
    expect(cols.rows).toHaveLength(4);
    for (const c of cols.rows) expect(c.is_nullable).toBe('NO');
  });

  it('a seed-style NULL declaration is completed, an explicitly empty one is refused', async () => {
    await db.query(`DELETE FROM settings_registry WHERE key = $1`, [KEY]);
    const ins = await db.query(
      `INSERT INTO settings_registry (key, group_name, kind, default_value, owner_door, screen, source)
       VALUES ($1, 'registry', 'bool', 'false'::jsonb, NULL, NULL, '9944 policy guard test')
       RETURNING owner_door, screen, disable_effect, policy_version`, [KEY]);
    expect(ins.rows[0].owner_door).toBe('admin_save_setting');
    expect(ins.rows[0].screen).toBe('/settings/registry');
    expect(ins.rows[0].disable_effect).toContain(KEY);
    expect(ins.rows[0].policy_version).toBe(1);
    await expect(db.query(
      `UPDATE settings_registry SET owner_door = '' WHERE key = $1`, [KEY])).rejects.toThrow();
    await expect(db.query(
      `UPDATE settings_registry SET disable_effect = '' WHERE key = $1`, [KEY])).rejects.toThrow();
    await expect(db.query(
      `UPDATE settings_registry SET policy_version = 0 WHERE key = $1`, [KEY])).rejects.toThrow();
  });

  it('a policy change increments policy_version for the next writes only', async () => {
    await db.query(
      `INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
       VALUES ('settings_registry_update', 'setting', $1, '{"policy_version": 1}'::jsonb, '9944 policy guard test')`, [KEY]);
    const upd = await db.query(
      `UPDATE settings_registry
          SET disable_effect = 'Disabling registry.policy.test stops the test behaviour; the stored value is kept.'
        WHERE key = $1 RETURNING policy_version`, [KEY]);
    expect(upd.rows[0].policy_version).toBe(2);
    const audit = await db.query(
      `SELECT after ->> 'policy_version' AS v FROM audit_log
        WHERE entity_type = 'setting' AND entity_id = $1 AND reason = '9944 policy guard test' LIMIT 1`, [KEY]);
    expect(audit.rows[0].v).toBe('1');
    const again = await db.query(
      `UPDATE settings_registry SET description = 'description only, not a policy change'
        WHERE key = $1 RETURNING policy_version`, [KEY]);
    expect(again.rows[0].policy_version).toBe(2);
  });
});
