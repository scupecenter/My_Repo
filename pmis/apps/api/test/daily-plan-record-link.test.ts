import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Migration 4135 (gap 16): the daily-plan record link. Source-text checks, no database: anchors exist in the 0826 text, the mirror is identical, the link is site-limited and off by default. */
const root = resolve(__dirname, "../../..");
const mig = readFileSync(resolve(root, "apps/api/prisma/migrations/4135_daily_plan_record_link/migration.sql"), "utf8");
const mirror = readFileSync(resolve(root, "db/sql/4135_daily_plan_record_link.sql"), "utf8");
const base = readFileSync(resolve(root, "db/sql/826_create_plan.sql"), "utf8");

describe("daily plan record link (4135)", () => {
  it("the mirror is byte-identical", () => expect(mirror).toBe(mig));
  it("the patch anchors exist in the 0826 text", () => {
    for (const m of mig.matchAll(/(\w+_old|old_t) text := \$q\$([\s\S]*?)\$q\$;/g)) expect(base, m[1]).toContain(m[2]!);
  });
  it("is additive, off by default and limited to the site of the row", () => {
    expect(mig).not.toMatch(/DROP |DELETE FROM|TO pmis_app/);
    expect(mig).toContain('"daily_plan_link": {"record_link": false}');
    expect(mig).toContain("r.site_id = p_site AND r.region_id = p_region");
    expect(mig).toContain("link_disabled");
  });
});
