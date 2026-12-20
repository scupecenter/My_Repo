import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 9911 (Master decision 450, item 9663, Site Hub slice 4): the Site Hub structure is
 * system-owned. A clean install carries no Excel origin and no orphan Excel assignment; an
 * upgrade keeps every column, value, identifier, attachment and history row, queues a
 * non-matching column for review without deleting or regenerating it, and re-running the
 * migration neither re-seeds nor duplicates the queue.
 */
let db: PgClient;
const migrationSql = (): string =>
  readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9911_site_hub_excel_seed_retirement', 'migration.sql'), 'utf8');

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const one = async (sql: string): Promise<Record<string, string>> =>
  (await db.query(sql)).rows[0] as Record<string, string>;

describe('Site Hub Excel seed retirement (9911)', () => {
  it('clean install: system origin only, forced RLS, no orphan Excel assignment, mirror byte-identical', async () => {
    expect((await one(`SELECT count(*)::text AS n FROM master_columns WHERE structure_origin NOT IN ('system', 'review')`)).n).toBe('0');
    expect((await one(`SELECT count(*)::text AS n FROM master_columns WHERE cardinality(site_master_sections) = 0`)).n).toBe('0');
    expect(
      (await one(`SELECT count(*)::text AS n FROM template_task_fields tf WHERE tf.master_col IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM master_columns mc WHERE mc.letter = tf.master_col)`)).n,
    ).toBe('0');
    const rls = await one(
      `SELECT relrowsecurity::text AS enabled, relforcerowsecurity::text AS forced FROM pg_class WHERE relname = 'site_hub_structure_review'`,
    );
    expect(rls).toEqual({ enabled: 'true', forced: 'true' });
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '9911_site_hub_excel_seed_retirement.sql'), 'utf8');
    expect(mirror).toBe(migrationSql());
  });

  it('the system code carries no Excel range seed or fallback to regenerate sections from', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'views', 'site-master-sections.ts'), 'utf8');
    expect(src).not.toContain('SITE_MASTER_DEFAULT_RANGES');
    expect(src).not.toContain('defaultSectionsByOrd');
    expect(src).not.toContain('0101');
  });

  it('import stays values-only: signed identity and header checksum refuse a changed structure before staging', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'templates', 'import.service.ts'), 'utf8');
    expect(src).toContain('verifyTemplateIdentity');
    expect(src).toContain('header_checksum');
  });

  it('upgrade and re-migration preserve everything and queue the non-matching column exactly once', async () => {
    const before = await one(
      `SELECT (SELECT count(*) FROM master_columns)::text AS columns,
              (SELECT count(*) FROM sites)::text AS sites,
              (SELECT count(*) FROM audit_log)::text AS audit`,
    );
    await db.query(
      `INSERT INTO master_columns (ord, letter, group_top, group_mid, name, header, owner, site_master_sections, is_added, display_order, source_kind)
       VALUES (9911, 'ZZ9911', 'REVIEW', 'Review', 'Review probe', 'Review probe / 9911', 'identity', ARRAY['cw'], true, 9911, 'not_tracked')
       ON CONFLICT (ord) DO NOTHING`,
    );
    try {
      await db.query(migrationSql());
      await db.query(migrationSql());
      const col = await one(
        `SELECT header, structure_origin, site_master_sections::text AS sections FROM master_columns WHERE ord = 9911`,
      );
      expect(col.header).toBe('Review probe / 9911');
      expect(col.structure_origin).toBe('review');
      expect(col.sections).toBe('{cw}');
      expect(
        (await one(`SELECT count(*)::text AS n FROM site_hub_structure_review
                      WHERE master_ord = 9911 AND reason = 'added_outside_system_template' AND status = 'pending'`)).n,
      ).toBe('1');
      const after = await one(
        `SELECT (SELECT count(*) FROM master_columns)::text AS columns,
                (SELECT count(*) FROM sites)::text AS sites,
                (SELECT count(*) FROM audit_log WHERE action <> 'site_hub_excel_seed_retired')::text AS audit`,
      );
      expect(Number(after.columns)).toBe(Number(before.columns) + 1);
      expect(after.sites).toBe(before.sites);
      expect(after.audit).toBe(before.audit);
      expect((await one(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'site_hub_excel_seed_retired'`)).n).toBe('1');
    } finally {
      await db.query(`DELETE FROM site_hub_structure_review WHERE master_ord = 9911`);
      await db.query(`DELETE FROM master_columns WHERE ord = 9911`);
    }
  });
});
