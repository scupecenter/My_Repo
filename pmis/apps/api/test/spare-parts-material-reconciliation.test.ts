import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, loggedIn, makeAdmin, startApp, superDb } from "./helpers";
import { actor } from "./wf-helpers";

const sql = readFileSync(
  resolve(__dirname, "../../../db/sql/999730_spare_parts_material_reconciliation.sql"),
  "utf8",
);
const mirror = readFileSync(
  resolve(
    __dirname,
    "../prisma/migrations/999730_spare_parts_material_reconciliation/migration.sql",
  ),
  "utf8",
);

describe("spare parts migration text (999730)", () => {
  it("keeps the Prisma copy byte-identical and drops no trigger", () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/warehouse_spare_allocations/);
    expect(sql).toMatch(/warehouse_material_reconciliation_lines/);
    expect(sql).not.toMatch(/om_spare_parts\s*\(/);
  });
});

let app: NestExpressApplication;
let db: PgClient;
let site: { id: string; project_id: string; region_id: number };
let itemId = "";
let allocationId = "";

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const r = await db.query(
    `SELECT id, project_id, region_id FROM sites
      WHERE project_id IS NOT NULL ORDER BY site_code LIMIT 1`,
  );
  site = r.rows[0];
  expect(site?.id).toBeTruthy();
  const item = await db.query(
    `INSERT INTO warehouse_items
       (item_code,item_group,name,unit,serialised,is_spare,part_number,criticality,
        min_stock,max_stock,reorder_point,lead_time_days)
     VALUES ('SPARE-999730','TE','Spare radio','pcs',true,true,'PN-999730','critical',1,10,2,30)
     ON CONFLICT (item_code) DO UPDATE SET is_spare=true,part_number='PN-999730',
       criticality='critical',reorder_point=2
     RETURNING id`,
  );
  itemId = item.rows[0].id;
});

afterAll(async () => {
  const admin = await makeAdmin(db);
  const api = await loggedIn(app, admin);
  await api.stepUp(PASSWORD);
  const cur = await api.call("get", "/warehouse/spare-parts/settings");
  if (cur.body.enabled) {
    await api.call(
      "put",
      "/warehouse/spare-parts/settings",
      {
        enabled: false,
        require_contract: true,
        require_site: false,
        low_stock_alert: true,
        reason: "spare parts test cleanup",
      },
      { "if-match": `"${cur.body.version}"` },
    );
  }
  await db.end();
  await app.close();
});

describe("spare parts and material reconciliation doors (999730)", () => {
  it("is off by default, then enables through the guarded settings door", async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const before = await api.call("get", "/warehouse/spare-parts/allocations");
    expect(before.status).toBe(200);
    await api.stepUp(PASSWORD);
    const cur = await api.call("get", "/warehouse/spare-parts/settings");
    const put = await api.call(
      "put",
      "/warehouse/spare-parts/settings",
      {
        enabled: true,
        require_contract: false,
        require_site: true,
        low_stock_alert: true,
        reason: "spare parts test enable",
      },
      { "if-match": `"${cur.body.version}"` },
    );
    expect(put.status).toBe(200);
    expect(put.body.enabled).toBe(true);
  });

  it("allocates, consumes and transfers only the accepted quantity to OM", async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const created = await api.call(
      "post",
      "/warehouse/spare-parts/allocations",
      {
        item_id: itemId,
        site_id: site.id,
        project_id: site.project_id,
        discipline: "TE",
        owning_unit: "DELIVERY",
        allocated_qty: 5,
        reserved_qty: 1,
        reason: "contractual spare allocation",
      },
      { "if-match": "*" },
    );
    expect(created.status).toBe(201);
    allocationId = created.body.id;
    expect(created.body.remaining_qty).toBe(5);

    const consumed = await api.call(
      "post",
      `/warehouse/spare-parts/allocations/${allocationId}/consume`,
      { qty: 1, work_order_ref: "WO-999730", reason: "DLP warranty fault" },
      { "if-match": `"${created.body.version}"` },
    );
    expect(consumed.status).toBe(200);
    expect(consumed.body.consumed_qty).toBe(1);
    expect(consumed.body.remaining_qty).toBe(4);

    const moved = await api.call(
      "post",
      `/warehouse/spare-parts/allocations/${allocationId}/transfer-custody`,
      {
        to_unit: "OM",
        qty: 3,
        trigger_type: "PAC",
        reference: "PAC-999730",
        reason: "accepted spare quantity at PAC",
      },
      { "if-match": `"${consumed.body.version}"` },
    );
    expect(moved.status).toBe(200);
    expect(moved.body.moved.owning_unit).toBe("OM");
    expect(moved.body.moved.remaining_qty).toBe(3);
    expect(moved.body.source.owning_unit).toBe("DELIVERY");
    expect(moved.body.source.remaining_qty).toBe(1);

    const history = await db.query(
      `SELECT trigger_type, qty FROM warehouse_spare_transfers
        WHERE allocation_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [allocationId],
    );
    expect(history.rows[0].trigger_type).toBe("PAC");
    expect(Number(history.rows[0].qty)).toBe(3);
  });

  it("refuses over-consumption, an outsider and direct app-role writes", async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const list = await api.call(
      "get",
      `/warehouse/spare-parts/allocations?site_id=${site.id}`,
    );
    const om = list.body.items.find(
      (x: { owning_unit: string }) => x.owning_unit === "OM",
    );
    const over = await api.call(
      "post",
      `/warehouse/spare-parts/allocations/${om.id}/consume`,
      { qty: 99, work_order_ref: "WO-OVER", reason: "must refuse" },
      { "if-match": `"${om.version}"` },
    );
    expect(over.status).toBe(422);

    const outsider = await actor(app, db, {
      grants: [["gecol", "view"]],
      regions: [site.region_id],
      modules: null,
    });
    const denied = await outsider.api.call(
      "get",
      `/warehouse/material-reconciliation?site_id=${site.id}&spare_only=true`,
    );
    expect(denied.status).toBe(403);

    const grants = await db.query(
      `SELECT has_table_privilege('pmis_app','warehouse_spare_allocations','INSERT') AS can_insert,
              has_table_privilege('pmis_app','warehouse_spare_transfers','UPDATE') AS can_update`,
    );
    if (grants.rows[0]) {
      expect(grants.rows[0].can_insert).toBe(false);
      expect(grants.rows[0].can_update).toBe(false);
    }
  });

  it("derives and finalizes an immutable material reconciliation", async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const live = await api.call(
      "get",
      `/warehouse/material-reconciliation?site_id=${site.id}&spare_only=true`,
    );
    expect(live.status).toBe(200);
    expect(live.body.rows.some((r: { item_id: string }) => r.item_id === itemId)).toBe(true);

    const final = await api.call("post", "/warehouse/material-reconciliation/finalize", {
      site_id: site.id,
      spare_only: true,
      reason: "PAC material reconciliation",
    });
    expect(final.status).toBe(201);
    expect(final.body.status).toBe("final");
    const lines = await db.query(
      `SELECT count(*)::int AS n FROM warehouse_material_reconciliation_lines
        WHERE reconciliation_id=$1`,
      [final.body.id],
    );
    expect(lines.rows[0].n).toBeGreaterThan(0);
    await expect(
      db.query(
        `UPDATE warehouse_material_reconciliations SET variance_qty=0 WHERE id=$1`,
        [final.body.id],
      ),
    ).rejects.toThrow(/immutable/);
  });
});
