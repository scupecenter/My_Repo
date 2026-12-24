import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, makeUser, superDb } from "./helpers";
import { addAssignment } from "./wf-helpers";

/** Migration 99871 (Master decision 397, item 10): contracts is one central PMO register, two
 * perspectives, all-or-none mandatory project/plan/request/responsible/due/procurement/invoice/
 * signature/supplier linkage (FK/CHECK, partial refused), project-filtered rows/search/totals. */
const TAG = randomBytes(3).toString("hex").toUpperCase();
let db: PgClient;
let lockDb: PgClient;
let memberA: string;
let memberB: string;
let adminId: string;
let projectA: string;
let projectB: string;
let siteA: string;
let siteB: string;
let procurementA: string;
let procurementB: string;
let before: { value: unknown; had: boolean };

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

const asUser = async <T,>(userId: string, fn: () => Promise<T>): Promise<T> => {
  await db.query("BEGIN");
  try {
    await beginAs(db, userId);
    await db.query("SET LOCAL ROLE sham_app");
    return await fn();
  } finally {
    await db.query("ROLLBACK");
  }
};

const register = (userId: string, perspective: string, project: string | null, search: string | null = null) =>
  asUser(userId, async () => {
    const r = await db.query(`SELECT public.pmo_contracts_register($1, $2, $3) AS r`, [perspective, project, search]);
    return r.rows[0].r as { rows: { contract_ref: string }[]; total: number; totals: { contract_value: string } };
  });

// Direct source: no plan item and no formal request are invented.
const fullLinkage = (project: string, procurement: string) => [
  "direct", project, null, null, memberA, "2027-01-31", procurement,
  `INV-${TAG}`, `SIG-${TAG}`, `SUP-${TAG}`,
];

beforeAll(async () => {
  lockDb = await superDb();
  await lockDb.query("SELECT pg_advisory_lock(770601)");
  db = await superDb();
  memberA = (await makeUser(db)).id;
  memberB = (await makeUser(db)).id;
  await addAssignment(db, memberA, { grants: [["contracts", "view"]] });
  await addAssignment(db, memberB, { grants: [["contracts", "view"]] });
  adminId = (await makeAdmin(db)).id;
  projectA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'contracts A') RETURNING id`, [`CA${TAG}`])).rows[0].id;
  projectB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'contracts B') RETURNING id`, [`CB${TAG}`])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2), ($3, $4)`, [projectA, memberA, projectB, memberB]);
  const mkSite = async (code: string, project: string) =>
    (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
      [`ZZ-CON-${TAG}-${code}`, project],
    )).rows[0].id as string;
  siteA = await mkSite("A", projectA);
  siteB = await mkSite("B", projectB);
  // Procurement is a register (the legacy projection table was retired by 3991):
  // procurement_ref names the register record's entity_id.
  const mkProcurement = async (site: string) =>
    (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'procurement', $1, 1, false, true, 'approved', $2::jsonb) RETURNING entity_id`,
      [site, JSON.stringify({ title: `procurement ${TAG}` })],
    )).rows[0].entity_id as string;
  procurementA = await mkProcurement(siteA);
  procurementB = await mkProcurement(siteB);
  const mkContract = async (ref: string, site: string, project: string, procurement: string, value: number) => {
    await db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, site_id, contract_value, start_date,
         linkage_source, project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date,
         procurement_ref, invoice_ref, signature_ref, supplier_ref)
       VALUES ($1, $1, $2, $3, '2026-01-01', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [ref, site, value, ...fullLinkage(project, procurement)],
    );
  };
  await mkContract(`CON-A-${TAG}`, siteA, projectA, procurementA, 100);
  await mkContract(`CON-B-${TAG}`, siteB, projectB, procurementB, 700);
  const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };
});

afterAll(async () => {
  await db.query(`DELETE FROM pmo_contracts WHERE contract_ref LIKE $1`, [`CON-%-${TAG}`]);
  await db.query(`DELETE FROM register_records WHERE register_key = 'procurement' AND entity_id = ANY($1::uuid[])`, [[procurementA, procurementB]]);
  await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  await db.end();
  await lockDb.query("SELECT pg_advisory_unlock(770601)");
  await lockDb.end();
});

describe("PMO unification contracts (99871)", () => {
  it("carries the nine typed linkage columns with FK and CHECK constraints", async () => {
    const c = await db.query(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pmo_contracts'
         AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date',
                             'procurement_ref','invoice_ref','signature_ref','supplier_ref')`,
    );
    expect(c.rows).toHaveLength(9);
    const types = Object.fromEntries(c.rows.map((r) => [r.column_name, r.data_type]));
    expect(types.project_ref).toBe("uuid");
    expect(types.responsible_ref).toBe("uuid");
    expect(types.procurement_ref).toBe("uuid");
    expect(types.due_date).toBe("date");
    const fk = await db.query(
      `SELECT count(*)::int AS n FROM pg_constraint
       WHERE conrelid = 'public.pmo_contracts'::regclass AND contype = 'f'
         AND conname LIKE '%_ref%'`,
    );
    expect(fk.rows[0].n).toBeGreaterThanOrEqual(2); // project + responsible FKs; procurement is a guarded register reference
    const chk = await db.query(
      `SELECT conname FROM pg_constraint
       WHERE conrelid = 'public.pmo_contracts'::regclass AND contype = 'c'
         AND conname IN ('pmo_contracts_linkage_all_or_none','pmo_contracts_linkage_ref_shape','pmo_contracts_due_date_order')`,
    );
    expect(chk.rows).toHaveLength(3);
    const pol = await db.query(
      `SELECT polname FROM pg_policy WHERE polrelid = 'public.pmo_contracts'::regclass
         AND polname = 'pmo_contracts_project_isolation'`,
    );
    expect(pol.rows).toHaveLength(1);
  });

  it("refuses partial linkage and fake references, accepts full linkage and legacy unlinked", async () => {
    await expect(db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, project_ref) VALUES ($1, 'partial', $2)`,
      [`CON-P-${TAG}`, projectA],
    )).rejects.toMatchObject({ code: "23514" });
    await expect(db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, linkage_source, project_ref, plan_item_ref, pmo_request_ref,
         responsible_ref, due_date, procurement_ref, invoice_ref, signature_ref, supplier_ref)
       VALUES ($1, 'fake', 'direct', gen_random_uuid(), NULL, NULL, $2, '2027-01-31', $3, 'I', 'S', 'SUP')`,
      [`CON-F-${TAG}`, memberA, procurementA],
    )).rejects.toMatchObject({ code: "23503" });
// direct with an invented formal request, and a fake plan item, are refused
    await expect(db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, linkage_source, project_ref, plan_item_ref, pmo_request_ref,
         responsible_ref, due_date, procurement_ref, invoice_ref, signature_ref, supplier_ref)
       VALUES ($1, 'direct-fake', 'direct', $2, NULL, gen_random_uuid(), $3, '2027-01-31', $4, 'I', 'S', 'SUP')`,
      [`CON-D-${TAG}`, projectA, memberA, procurementA],
    )).rejects.toMatchObject({ code: "23514" });
    await expect(db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, linkage_source, project_ref, plan_item_ref, pmo_request_ref,
         responsible_ref, due_date, procurement_ref, invoice_ref, signature_ref, supplier_ref)
       VALUES ($1, 'plan-fake', 'plan', $2, gen_random_uuid(), NULL, $3, '2027-01-31', $4, 'I', 'S', 'SUP')`,
      [`CON-PL-${TAG}`, projectA, memberA, procurementA],
    )).rejects.toThrow();
    await expect(db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en, linkage_source, project_ref, plan_item_ref, pmo_request_ref,
         responsible_ref, due_date, procurement_ref, invoice_ref, signature_ref, supplier_ref)
       VALUES ($1, 'procurement-fake', 'direct', $2, NULL, NULL, $3, '2027-01-31', gen_random_uuid(), 'I', 'S', 'SUP')`,
      [`CON-PR-${TAG}`, projectA, memberA],
    )).rejects.toThrow();
    await db.query(`INSERT INTO pmo_contracts (contract_ref, title_en) VALUES ($1, 'legacy')`, [`CON-L-${TAG}`]);
    const legacy = await register(memberA, "project", projectA, `CON-L-${TAG}`);
    expect(legacy.total).toBe(0); // unlinked legacy stays central-only
  });

  it("project perspective sees only its own rows, search and totals; PMO admin sees both", async () => {
    const a = await register(memberA, "project", projectA);
    expect(a.rows.map((r) => r.contract_ref)).toEqual([`CON-A-${TAG}`]);
    expect(Number(a.totals.contract_value)).toBe(100);
    const searchB = await register(memberA, "project", projectA, `CON-B-${TAG}`);
    expect(searchB.total).toBe(0);
    await expect(register(memberA, "project", projectB)).rejects.toThrow();
    // A fresh legacy row in this test too: the central perspective must include it, a project never does.
    await db.query(`INSERT INTO pmo_contracts (contract_ref, title_en) VALUES ($1, 'legacy')`, [`CON-L2-${TAG}`]);
    const pmo = await register(adminId, "pmo", null, TAG);
    expect(pmo.rows.map((r) => r.contract_ref).sort()).toEqual(
      [`CON-A-${TAG}`, `CON-B-${TAG}`, `CON-L-${TAG}`, `CON-L2-${TAG}`].sort(),
    );
    expect(Number(pmo.totals.contract_value)).toBe(800);
  });

  it("RLS: with isolation on, a member cannot read the other project's contracts directly", async () => {
    await writeConfig({ enabled: true, isolation: true });
    try {
      const seen = await asUser(memberA, async () => {
        const r = await db.query(
          `SELECT contract_ref FROM pmo_contracts WHERE contract_ref LIKE $1 ORDER BY 1`, [`CON-%-${TAG}`],
        );
        return r.rows.map((x) => x.contract_ref as string);
      });
      expect(seen).toEqual([`CON-A-${TAG}`]);
    } finally {
      await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
    }
  });
});
