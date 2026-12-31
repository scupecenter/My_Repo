import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DOM-16: every static route in App.tsx has at least one link in the
 * web code, or is on this short allow list (auth/mock/external-link
 * pages and settings tabs reached by generated deep links). The
 * eleven formerly orphan pages are named explicitly.
 */
const SRC = join(process.cwd(), "src");
const ALLOW = new Set([
  "/*", "/forgot-password", "/mock-m365", "/mock-m365/step-up",
  "/reset-password", "/step-up-done", "automation-suite/approve",
  "admin/settings/automation-tower",
]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("DOM-16 route links", () => {
  it("no orphan static route outside the allow list", () => {
    const app = readFileSync(join(SRC, "App.tsx"), "utf8");
    const routes = [...new Set([...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]))]
      .filter((r) => r !== "*" && !r.includes(":"));
    const linked = walk(SRC)
      .filter((p) => /\.(ts|tsx)$/.test(p) && !p.endsWith("App.tsx") && !p.includes(".test."))
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    const orphans = routes.filter((r) => !ALLOW.has(r) && !linked.includes(`/${r}`));
    expect(orphans).toEqual([]);
    for (const page of ["/pmo/reports", "/pmo/library", "/pmo/launch-scenarios",
      "/admin/settings/activation-centre", "/admin/settings/module-settings",
      "/reports/packs", "/reports/settings-insights", "/link-proposals"]) {
      expect(linked).toContain(page);
    }
    // Replaced pages redirect instead of rendering a second copy.
    expect(app).toContain('path="pmo/foundation" element={<Navigate to="/pmo/dashboards" replace />}');
    expect(app).toContain('path="dashboard/pmo-settings-digest" element={<Navigate to="/admin/settings" replace />}');
  });
});
