import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, makeUser, superDb } from "./helpers";
import { addAssignment } from "./wf-helpers";

/** Multi Project isolation (migrations 9432 and 9445): off by default; when on, a person sees the sites of their own projects only. */
const TAG = randomBytes(3).toString("hex").toUpperCase();
let db: PgClient;
let member: string;
let outsider: string;
let adminId: string;
let projectA: string;
let projectB: string;
let siteA: string;
let siteB: string;
let siteNone: string;
let before: { value: unknown; had: boolean };
let lockDb: PgClient;
const LOCK = 770601; // one test file at a time may change multi_project.config on the shared database
const ON = { enabled: true, isolation: true }; // Multi Project and project isolation both on

const writeConfig = async (v: Record<string, unknown> | null) => {
  if (v === null) {
    await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
    return;
  }
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('multi_project.config', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(v)],
  );
};
/** Sets the config for one test body only; the original row is put back afterwards, so isolation is on only inside the test. */
const withConfig = async (
  v: Record<string, unknown>,
  fn: () => Promise<void>,
) => {
  await writeConfig(v);
  try {
    await fn();
  } finally {
    await writeConfig(
      before.had ? (before.value as Record<string, unknown>) : null,
    );
  }
};

beforeAll(async () => {
  lockDb = await superDb();
  await lockDb.query("SELECT pg_advisory_lock($1)", [LOCK]);
  db = await superDb();
  member = (await makeUser(db)).id;
  outsider = (await makeUser(db)).id;
  // Both hold an all-regions assignment, so the region policies let them reach the project policies under test.
  await addAssignment(db, member, { grants: [["sites", "view"]] });
  await addAssignment(db, outsider, { grants: [["sites", "view"]] });
  adminId = (await makeAdmin(db)).id;
  projectA = (
    await db.query(
      `INSERT INTO projects (code, name_en) VALUES ($1, 'isolation A') RETURNING id`,
      [`ZA${TAG}`],
    )
  ).rows[0].id;
  projectB = (
    await db.query(
      `INSERT INTO projects (code, name_en) VALUES ($1, 'isolation B') RETURNING id`,
      [`ZB${TAG}`],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`,
    [projectA, member],
  );
  const mk = async (code: string, project: string | null) =>
    (
      await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
        [`ZZ-ISO-${TAG}-${code}`, project],
      )
    ).rows[0].id as string;
  siteA = await mk("A", projectA);
  siteB = await mk("B", projectB);
  siteNone = await mk("N", null);
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, updated_at)
     SELECT s.id, 1, td.id, 'entry', 0, 2, now()
     FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B11' WHERE s.id = $1`,
    [siteA],
  );
  const prev = await db.query(
    `SELECT value FROM settings WHERE key = 'multi_project.config'`,
  );
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };
});
afterAll(async () => {
  await db.query(
    `DELETE FROM document_task_snapshots WHERE task_id IN (SELECT id FROM task_instances WHERE site_id = ANY($1::uuid[]))`,
    [[siteA, siteB, siteNone]],
  );
  await db.query(`DELETE FROM task_instances WHERE site_id = ANY($1::uuid[])`, [
    [siteA, siteB, siteNone],
  ]);
  await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [
    [siteA, siteB, siteNone],
  ]);
  await db.query(
    `DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`,
    [[projectA, projectB]],
  );
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [
    [projectA, projectB],
  ]);
  if (before.had)
    await db.query(
      `UPDATE settings SET value = $1::jsonb WHERE key = 'multi_project.config'`,
      [JSON.stringify(before.value)],
    );
  else
    await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
  await db.end();
  await lockDb.query("SELECT pg_advisory_unlock($1)", [LOCK]);
  await lockDb.end();
});

const seen = async (
  userId: string | null,
  over: Record<string, unknown> = {},
): Promise<string[]> => {
  await db.query("BEGIN");
  try {
    await beginAs(db, userId, over);
    await db.query("SET LOCAL ROLE sham_app");
    const r = await db.query(
      `SELECT site_code FROM sites WHERE site_code LIKE $1 ORDER BY site_code`,
      [`ZZ-ISO-${TAG}-%`],
    );
    return r.rows.map((x) => (x.site_code as string).slice(-1));
  } finally {
    await db.query("ROLLBACK");
  }
};
type Tried = { ok: boolean; code?: string; message?: string; rows?: number };
/** Runs one statement as sham_app for a person in a transaction that is always rolled back; reports the error code or the row count. */
const tryAs = async (
  userId: string | null,
  sql: string,
  params: unknown[] = [],
  over: Record<string, unknown> = {},
): Promise<Tried> => {
  await db.query("BEGIN");
  try {
    await beginAs(db, userId, over);
    await db.query("SET LOCAL ROLE sham_app");
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rowCount ?? 0 };
  } catch (e) {
    const x = e as { code?: string; message?: string };
    return { ok: false, code: x.code, message: x.message };
  } finally {
    await db.query("ROLLBACK");
  }
};

describe("project isolation", () => {
  it("is off by default: everyone sees every site", async () => {
    await withConfig({}, async () => {
      expect(await seen(member)).toEqual(["A", "B", "N"]);
      expect(await seen(outsider)).toEqual(["A", "B", "N"]);
    });
  });

  it("stays off while Multi Project itself is off, even with the isolation key on", async () => {
    await withConfig({ enabled: false, isolation: true }, async () => {
      expect(await seen(outsider)).toEqual(["A", "B", "N"]);
    });
  });

  it("fails closed: a present non-boolean isolation value counts as on, an absent key as off, and nothing errors", async () => {
    await withConfig({ enabled: true, isolation: "yes" }, async () => {
      expect(await seen(outsider)).toEqual(["N"]);
    });
    await withConfig({ enabled: true, isolation: { on: 1 } }, async () => {
      expect(await seen(outsider)).toEqual(["N"]);
    });
    await withConfig({ enabled: true, isolation: null }, async () => {
      expect(await seen(outsider)).toEqual(["N"]);
    });
    await withConfig({ enabled: true }, async () => {
      expect(await seen(outsider)).toEqual(["A", "B", "N"]);
    });
    await withConfig({ enabled: "yes", isolation: true }, async () => {
      expect(await seen(outsider)).toEqual(["A", "B", "N"]);
    });
  });

  it("when on, a member sees their project and unassigned sites, an outsider only unassigned ones, a System Admin all", async () => {
    await withConfig(ON, async () => {
      expect(await seen(member)).toEqual(["A", "N"]);
      expect(await seen(outsider)).toEqual(["N"]);
      expect(await seen(adminId)).toEqual(["A", "B", "N"]);
    });
  });

  it("the seed path (migration role) sees all three sites with isolation on", async () => {
    await withConfig(ON, async () => {
      await db.query("BEGIN");
      try {
        await db.query("SET LOCAL ROLE sham_migrator");
        await db.query("SELECT set_config('app.region_ids', '*', true)");
        const r = await db.query(
          `SELECT site_code FROM sites WHERE site_code LIKE $1 ORDER BY site_code`,
          [`ZZ-ISO-${TAG}-%`],
        );
        expect(r.rows.map((x) => (x.site_code as string).slice(-1))).toEqual([
          "A",
          "B",
          "N",
        ]);
      } finally {
        await db.query("ROLLBACK");
      }
    });
  });

  it("a background job context (no person, via job, with a job name) is exempt from isolation; a person never gets that path", async () => {
    await withConfig(ON, async () => {
      // A job context carries no region, so the region policies still hide the sites themselves;
      // the isolation helper is what the exemption governs.
      const visible = async (userId: string | null, over: Record<string, unknown>) => {
        await db.query("BEGIN");
        try {
          await beginAs(db, userId, over);
          await db.query("SET LOCAL ROLE sham_app");
          const r = await db.query(`SELECT app_project_visible($1) AS v`, [projectA]);
          return r.rows[0].v as boolean;
        } finally {
          await db.query("ROLLBACK");
        }
      };
      expect(await visible(null, { via: "job", jobName: "isolation_test" })).toBe(true);
      expect(await visible(null, { via: "job" })).toBe(false);
      expect(await visible(outsider, { via: "job", jobName: "isolation_test" })).toBe(false);
    });
  });

  it("when on, a member can write a site of their project (positive control) but not a site of another one", async () => {
    await withConfig(ON, async () => {
      // updated_at is a column the application role may write; site creation itself is a definer door.
      expect(
        await tryAs(member, `UPDATE sites SET updated_at = updated_at WHERE id = $1`, [siteA]),
      ).toMatchObject({ ok: true, rows: 1 });
      expect(
        await tryAs(member, `UPDATE sites SET updated_at = updated_at WHERE id = $1`, [siteB]),
      ).toMatchObject({ ok: true, rows: 0 });
      expect(
        await tryAs(outsider, `UPDATE sites SET updated_at = updated_at WHERE id = $1`, [siteA]),
      ).toMatchObject({ ok: true, rows: 0 });
      const del = await tryAs(outsider, `DELETE FROM sites WHERE id = $1`, [siteA]);
      expect(del.ok).toBe(false);
      expect(del.code).toBe("42501");
    });
  });

  it("when on, a member cannot move a site of theirs into a project they do not belong to", async () => {
    await withConfig(ON, async () => {
      const r = await tryAs(
        member,
        `UPDATE sites SET project_id = $2 WHERE id = $1`,
        [siteA, projectB],
      );
      expect(r.ok).toBe(false);
      expect(r.code).toBe("42501");
      expect(r.message).toMatch(/row-level security policy/);
    });
  });

  it("when on, a site-bound table follows its site: task rows of a project site are hidden from an outsider", async () => {
    const seenTasks = async (userId: string) =>
      (
        await tryAs(userId, `SELECT 1 FROM task_instances WHERE site_id = $1`, [
          siteA,
        ])
      ).rows;
    await withConfig(ON, async () => {
      expect(await seenTasks(member)).toBe(1);
      expect(await seenTasks(outsider)).toBe(0);
    });
    await withConfig({}, async () => {
      expect(await seenTasks(outsider)).toBe(1);
    });
  });

  it("adds restrictive policies only, and every RLS table with a uuid site_id has one", async () => {
    const p = await db.query(
      `SELECT count(*)::int AS n FROM pg_policies WHERE policyname = 'project_isolation' AND permissive <> 'RESTRICTIVE'`,
    );
    expect(p.rows[0].n).toBe(0);
    const missing = await db.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relname NOT IN ('projects', 'project_members')
        AND (c.relname = 'sites' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'site_id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped))
        AND NOT EXISTS (SELECT 1 FROM pg_policies x WHERE x.schemaname = 'public' AND x.tablename = c.relname AND x.policyname = 'project_isolation')
      ORDER BY 1`);
    expect(
      missing.rows.map((r) => r.relname),
      "new site-bound table without project_isolation: see docs/specs/multi-project-isolation.md",
    ).toEqual([]);
  });

  it("the definer door guard refuses an outsider and admits a member, an admin and the off switch (EXC-2488)", async () => {
    const guard = async (userId: string, fn: string, arg: string) =>
      tryAs(userId, `SELECT ${fn}($1)`, [arg]);
    await withConfig(ON, async () => {
      expect(await guard(outsider, "app_project_isolation_require_project", projectA)).toMatchObject({ ok: false, code: "42501" });
      expect(await guard(member, "app_project_isolation_require_project", projectA)).toMatchObject({ ok: true });
      expect(await guard(adminId, "app_project_isolation_require_project", projectB)).toMatchObject({ ok: true });
      expect(await guard(outsider, "app_project_isolation_require_site", siteA)).toMatchObject({ ok: false, code: "42501" });
      expect(await guard(member, "app_project_isolation_require_site", siteA)).toMatchObject({ ok: true });
      expect(await guard(outsider, "app_project_isolation_require_site", siteNone)).toMatchObject({ ok: true });
    });
    await withConfig({}, async () => {
      expect(await guard(outsider, "app_project_isolation_require_project", projectA)).toMatchObject({ ok: true });
    });
  });

  it("every RLS table bound by uuid project_id also has the restrictive policy, forced where a permissive policy exists (EXC-2488)", async () => {
    const missing = await db.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relname NOT IN ('projects', 'project_members')
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'project_id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped)
        AND NOT EXISTS (SELECT 1 FROM pg_policies x WHERE x.schemaname = 'public' AND x.tablename = c.relname AND x.policyname = 'project_isolation')
      ORDER BY 1`);
    expect(missing.rows.map((r) => r.relname)).toEqual([]);
    const unforced = await db.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity
        AND EXISTS (SELECT 1 FROM pg_policies x WHERE x.schemaname = 'public' AND x.tablename = c.relname AND x.policyname = 'project_isolation')
        AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive)
      ORDER BY 1`);
    expect(unforced.rows.map((r) => r.relname)).toEqual([]);
  });

  it("the definer inventory lists doors and their guard state, and PUBLIC cannot execute the new functions (EXC-2488)", async () => {
    const report = await db.query(`SELECT door, guarded FROM definer_project_isolation_report()`);
    expect(report.rowCount).toBeGreaterThan(0);
    for (const r of report.rows) expect(typeof r.guarded).toBe("boolean");
    const pub = await db.query(`
      SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND proname IN ('app_project_isolation_require_project', 'app_project_isolation_require_site',
                        'project_isolation_sweep', 'definer_project_isolation_report')
        AND has_function_privilege('public', p.oid, 'EXECUTE')`);
    expect(pub.rows).toEqual([]);
  });

  it("the helpers are owned by sham_definer and the policy, not the helper, tests the seed path", async () => {
    const o = await db.query(
      `SELECT proname, pg_get_userbyid(proowner) AS owner, prosrc FROM pg_proc WHERE proname IN ('app_project_isolation_on', 'app_project_visible', 'app_site_project_visible', 'app_project_job_context')`,
    );
    expect(o.rowCount).toBe(4);
    for (const r of o.rows) {
      expect(r.owner).toBe("sham_definer");
      expect(r.prosrc).not.toMatch(/app_is_seeding/);
    }
  });
});

describe("the isolation setting door (migration 9445)", () => {
  const save = async (value: Record<string, unknown>) => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId, {
        mfa: true,
        stepupUntil: new Date(Date.now() + 600_000),
      });
      const r = await db.query(
        `SELECT admin_save_multi_project($1::jsonb, 'isolation door test', NULL) AS j`,
        [JSON.stringify(value)],
      );
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'multi_project_update' AND reason = 'isolation door test'`,
      );
      await db.query("COMMIT");
      return {
        j: r.rows[0].j as Record<string, unknown>,
        audits: audit.rows[0].n as number,
      };
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
  const base = {
    enabled: true,
    picker_after_login: false,
    switcher_visible: true,
    default_project_code: "program",
    allow_cross_project_links: false,
    portfolio_readonly: true,
  };

  it("round-trips isolation, keeps it when the key is missing, refuses a non-boolean, and audits each save", async () => {
    await writeConfig({});
    try {
      const on = await save({ ...base, isolation: true });
      expect(on.j.isolation).toBe(true);
      expect(on.audits).toBeGreaterThanOrEqual(1);
      const kept = await save(base);
      expect(kept.j.isolation).toBe(true);
      const off = await save({ ...base, isolation: false });
      expect(off.j.isolation).toBe(false);
      await expect(save({ ...base, isolation: "yes" })).rejects.toThrow();
      const src = await db.query(
        `SELECT prosrc FROM pg_proc WHERE proname = 'admin_save_multi_project'`,
      );
      expect(src.rows[0].prosrc).toContain("app_actor_is_system_admin");
    } finally {
      await writeConfig(
        before.had ? (before.value as Record<string, unknown>) : null,
      );
    }
  });
});
