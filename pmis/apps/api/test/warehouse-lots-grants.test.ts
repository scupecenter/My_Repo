import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Migration 3822: who holds a privilege on wh_movement_lots. Text checks, no database. */
const sql = readFileSync(resolve(__dirname, "../../../db/sql/202701021731_warehouse_lots.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../prisma/migrations/202701021731_warehouse_lots/migration.sql"), "utf8");
const grants = sql.split("\n").filter((l) => /^\s*GRANT\b.*wh_movement_lots/i.test(l) && !l.trim().startsWith("--"));

describe("wh_movement_lots grants (migration 3822)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });
  it("the reset owner holds SELECT and DELETE only, as every delete table of the reset plan", () => {
    const reset = grants.filter((l) => /pmis_reset_owner/.test(l));
    expect(reset).toHaveLength(1);
    expect(reset[0]).toMatch(/GRANT SELECT, DELETE ON public\.wh_movement_lots TO pmis_reset_owner;/);
    expect(sql).not.toMatch(/GRANT[^;]*UPDATE[^;]*wh_movement_lots[^;]*pmis_reset_owner/);
  });
  it("no other role gets a write privilege on the table", () => {
    for (const l of grants) if (!/pmis_reset_owner/.test(l)) expect(l).not.toMatch(/INSERT|UPDATE|DELETE|ALL/i);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_movement_lots FROM pmis_app;/);
  });
});
