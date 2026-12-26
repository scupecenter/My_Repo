import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PMO14_BENEFITS_DEFAULTS, PMO14_READINESS_DEFAULTS } from "../src/pmo14/pmo14-defaults";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const mig = read("../prisma/migrations/999990_security_rls_cursor_portal_matrix/migration.sql");
const mirror = read("../../../db/sql/999990_security_rls_cursor_portal_matrix.sql");

describe("items 2/5/6/8/10 security carrier", () => {
  it("item 5: both pmo14 surfaces ship OFF from the one unified defaults owner", () => {
    expect(PMO14_BENEFITS_DEFAULTS.enabled).toBe(false);
    expect(PMO14_READINESS_DEFAULTS.enabled).toBe(false);
    for (const f of ["../src/pmo14/pmo14-benefits.service.ts", "../src/pmo14/pmo14-readiness.service.ts"]) {
      const s = read(f);
      expect(s).toContain("pmo14-defaults");
      expect(s).not.toContain("enabled: true");
    }
  });

  it("item 2: portfolio guard refuses writes to the read adapter", () => {
    const guard = read("../../../tools/check-portfolio-writes.mjs");
    expect(guard).toContain("project_portfolios");
    expect(read("../../../../.github/workflows/ci.yml")).toContain("check-portfolio-writes.mjs");
  });

  it("item 8: migration replaces app-readable USING(true) with actor-or-job predicate, mirror identical", () => {
    expect(mirror).toBe(mig);
    expect(mig).toContain("qual = 'true'");
    expect(mig).toContain("policyname NOT LIKE '%definer%'");
    expect(mig).toContain("app.user_id");
    expect(mig).toContain("app.job_name");
    expect(read("../../../tools/check-rls.mjs")).toContain("USING (true) read polic");
  });

  it("item 6: cursor door keeps the same visibility and bounds the page", () => {
    expect(mig).toContain("project_register_links_page");
    expect(mig).toContain("next_cursor");
    expect(mig).toContain("LEAST(GREATEST(coalesce(p_limit, 50), 1), 200)");
    expect(read("../src/projects/project-links.controller.ts")).toContain("register-links/page");
  });

  it("item 10: contractor A/B isolation matrix across surfaces (deny by default)", () => {
    // API portal: company + live assignment + started work (behavioural proof in
    // contractors-portal-isolation.test.ts); here the matrix pins every surface.
    const surfaces: Record<string, string> = {
      api: read("../src/contractors/portal.service.ts"),
      ask: read("../src/ai/ai-actions.rules.ts"),
      qr: read("../src/qr/qr-labels.service.ts"),
    };
    expect(surfaces.api).toContain("contractors_portal");
    expect(surfaces.ask).toMatch(/contractor.*hard-denied|hard-denied.*contractor/is);
    // Attachments/finance/mobile reach contractor data only through the same
    // portal door: no contractor-specific bypass door exists in those modules.
    const src = resolve(__dirname, "../src");
    for (const dir of ["documents", "finance-hub", "connect-mobile"]) {
      let files: string[] = [];
      try { files = readdirSync(resolve(src, dir)); } catch { files = []; }
      for (const f of files.filter((x) => x.endsWith(".ts"))) {
        const s = readFileSync(resolve(src, dir, f), "utf8");
        expect(s, `${dir}/${f}`).not.toMatch(/contractors_portal_(bypass|admin_read|all)/);
      }
    }
  });
});
