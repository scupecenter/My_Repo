import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Item 29 follow-up (contract 0.15.9877): checks of the 8076 migration text that need no database. */
const sql = readFileSync(resolve(__dirname, "../../../db/sql/8076_recurrence_carry_over.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../prisma/migrations/8076_recurrence_carry_over/migration.sql"), "utf8");

describe("carried-to read (migration 8076)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });
  it("adds only the read function, in 6021's '<entity id>#<row number>' tag format", () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION meeting_carried_to\(p_record uuid\) RETURNS jsonb/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION meeting_carry_actions/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION admin_save_meeting_carry_over/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION meeting_carry_over_json/);
    expect(sql).toMatch(/y ->> 'carried_from' = r\.entity_id::text \|\| '#' \|\| s\.rn/);
  });
  it("is read only, definer-owned, and executable by the app role", () => {
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/ALTER FUNCTION meeting_carried_to\(uuid\) OWNER TO pmis_definer/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION meeting_carried_to\(uuid\) FROM PUBLIC/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION meeting_carried_to\(uuid\) TO pmis_app/);
  });
});
