import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 4247 (gap 18): site document expiry is a source of the expiry radar. Source-text checks, no database: the patch anchors must exist in the 1450 text
 * it patches, the mirror is byte-identical, and nothing is created (no table, column, grant to pmis_app).
 */
const root = resolve(__dirname, "../../..");
const mig = readFileSync(resolve(root, "apps/api/prisma/migrations/4247_site_document_expiry_radar/migration.sql"), "utf8");
const mirror = readFileSync(resolve(root, "db/sql/4247_site_document_expiry_radar.sql"), "utf8");
const base = readFileSync(resolve(root, "db/sql/1450_expiry_radar_sources.sql"), "utf8");

const dollar = (name: string): string => {
  const m = new RegExp(`${name} text := \\$q\\$([\\s\\S]*?)\\$q\\$;`).exec(mig);
  if (!m) throw new Error(`no ${name}`);
  return m[1]!;
};

describe("site document expiry radar source (4247)", () => {
  it("the mirror is byte-identical", () => expect(mirror).toBe(mig));
  it("every patch anchor exists in the 1450 text", () => {
    for (const k of ["notify_marker", "name_en_old", "name_ar_old", "lab_en_old", "lab_ar_old", "cand_marker", "v_old1", "v_old2"]) expect(base, k).toContain(dollar(k));
  });
  it("is additive: no table, no column, no grant to the app role, entry disabled", () => {
    expect(mig).not.toMatch(/CREATE TABLE|ALTER TABLE|ADD COLUMN|TO pmis_app/);
    expect(mig).toContain("'enabled', false");
  });
  it("reads only approved slots of types that track expiry on active sites", () => {
    expect(mig).toContain("dt.has_expiry");
    expect(mig).toContain("s.status = 'approved'");
    expect(mig).toContain("si.is_active");
  });
});
