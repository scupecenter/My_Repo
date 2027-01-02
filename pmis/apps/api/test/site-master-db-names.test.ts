import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 0158: the database names "site360..." became "site_master...", and nothing in public still carries the old name. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('Site Master database names (0158)', () => {
  it('has the renamed view, column and functions and no function, view or column with the old name', async () => {
    const q = async (sql: string): Promise<{ n: string }[]> => (await db.query(sql)).rows as { n: string }[];
    expect((await q(`SELECT count(*)::text AS n FROM pg_views WHERE schemaname = 'public' AND viewname IN ('excel_values', 'site_master_task_cells')`))[0]!.n).toBe('2');
    expect((await q(`SELECT count(*)::text AS n FROM information_schema.columns WHERE table_name = 'excel_columns' AND column_name = 'site_master_sections'`))[0]!.n).toBe('1');
    expect((await q(`SELECT count(*)::text AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname IN ('site_master_set_sections', 'site_master_column_create', 'site_master_col_can_admin')`))[0]!.n).toBe('3');
    expect((await q(`SELECT count(*)::text AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND (p.proname LIKE 'site360%' OR p.prosrc LIKE '%site360%')`))[0]!.n).toBe('0');
    expect((await q(`SELECT count(*)::text AS n FROM pg_views WHERE schemaname = 'public' AND (viewname LIKE 'site360%' OR definition LIKE '%site360%')`))[0]!.n).toBe('0');
    expect((await q(`SELECT count(*)::text AS n FROM saved_views WHERE screen_key LIKE 'site360-%'`))[0]!.n).toBe('0');
  });

  it('excel_columns is the physical table, excel_values is the renamed read model, retired names are compatibility views, and no stored function still names the retired template, sheet or objects', async () => {
    const views = await db.query(
      `SELECT c.relname, c.relkind, coalesce(c.reloptions::text, '') AS opts,
              has_table_privilege('pmis_app', c.oid, 'SELECT') AS can_select,
              has_table_privilege('pmis_app', c.oid, 'INSERT') AS can_insert,
              has_table_privilege('pmis_app', c.oid, 'UPDATE') AS can_update,
              has_table_privilege('pmis_app', c.oid, 'DELETE') AS can_delete
         FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relname IN ('excel_columns', 'excel_values', 'master_columns', 'site_master_values')
        ORDER BY c.relname`,
    );
    expect(views.rows).toHaveLength(4);
    const kinds = Object.fromEntries((views.rows as { relname: string; relkind: string }[]).map((r) => [r.relname, r.relkind]));
    expect(kinds).toEqual({ excel_columns: 'r', excel_values: 'v', master_columns: 'v', site_master_values: 'v' });
    for (const row of views.rows as { relname: string; opts: string; can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean }[]) {
      if (row.relname !== 'excel_columns') expect(row.opts).toContain('security_invoker=true');
      expect(row.can_select).toBe(true);
      expect(row.can_insert).toBe(false);
      expect(row.can_update).toBe(false);
      expect(row.can_delete).toBe(false);
    }
    const stale = await db.query(
      `SELECT count(*)::text AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE ns.nspname = 'public' AND p.prokind = 'f'
          AND (position($1 IN p.prosrc) > 0 OR position($2 IN p.prosrc) > 0
               OR position($3 IN p.prosrc) > 0 OR position($4 IN p.prosrc) > 0
               OR p.prosrc ~ $5 OR p.prosrc ~ $6)`,
      ["'TPL-MASTER'", "'Master'", "'Master!'", '/exports/master/', '\\mmaster_columns\\M', '\\msite_master_values\\M'],
    );
    expect((stale.rows[0] as { n: string }).n).toBe('0');
  });

  it('keeps the grants of the renamed functions: the door is callable by the application role and not by PUBLIC', async () => {
    const r = await db.query(
      `SELECT p.proname, p.prosecdef, has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec
         FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE ns.nspname = 'public' AND p.proname IN ('site_master_set_sections', 'site_master_column_create')`,
    );
    expect(r.rows).toHaveLength(2);
    for (const row of r.rows as { prosecdef: boolean; public_exec: boolean }[]) {
      expect(row.prosecdef).toBe(true);
      expect(row.public_exec).toBe(false);
    }
  });
});
