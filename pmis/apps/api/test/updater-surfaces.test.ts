import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { updaterMobileSummary, updaterReportCenter } from "../src/settings/updater-surfaces";

const SECRET = "super-secret-value-123";
const feed = {
  enabled: true, host: "updates.example", feed_url: `https://updates.example/feed?token=${SECRET}`,
  support_centre_url: `https://updates.example/support/${SECRET}`, secret: SECRET,
};
const totals = {
  cases_total: 250, cases_open: 40, cases_breached: 7, cases_resolved: 180,
  last_case_at: "2026-12-27T03:00:00Z",
};
const byStatus = [
  { key: "open", count: 20 }, { key: "in_progress", count: 15 }, { key: "waiting", count: 5 },
  { key: "resolved", count: 180 }, { key: "closed", count: 30 },
];
const bySeverity = [
  { key: "critical", count: 10 }, { key: "high", count: 60 },
  { key: "medium", count: 100 }, { key: "low", count: 80 },
];
const recent = [
  { id: "c1", status: "open", severity: "critical", opened_at: "2026-12-27T03:00:00Z", resolved_at: null, breached: true, title: SECRET, description: SECRET },
  { id: "c2", status: "resolved", severity: "low", opened_at: "2026-12-26T03:00:00Z", resolved_at: "2026-12-26T04:00:00Z", breached: false, title: SECRET },
];

/** Package 34 point 9: Updater/Support Mobile + Report Center surfaces. */
describe("updater/support surfaces (package 34, point 9)", () => {
  it("mobile summary: real totals over the whole table (no 100 cap), no secret/URL", () => {
    const m = updaterMobileSummary(feed, totals);
    expect(m).toMatchObject({
      surface: "mobile", connector: "updater_support", read_only: true, enabled: true,
      host_configured: true, feed_configured: true, support_centre_configured: true,
      cases_total: 250, cases_open: 40, cases_breached: 7, cases_resolved: 180,
    });
    expect(JSON.stringify(m)).not.toContain(SECRET);
    expect(JSON.stringify(m)).not.toContain("updates.example");
  });
  it("report center: aggregates by status/severity + sanitized recent log, no secret/URL/title", () => {
    const r = updaterReportCenter(feed, totals, byStatus, bySeverity, recent);
    expect(r.surface).toBe("report_center");
    expect(r.totals).toMatchObject({ cases: 250, open: 40, breached: 7, resolved: 180 });
    expect(r.by_status).toEqual(expect.arrayContaining([{ key: "open", count: 20 }, { key: "resolved", count: 180 }]));
    expect(r.by_severity).toEqual(expect.arrayContaining([{ key: "critical", count: 10 }]));
    expect(r.recent).toHaveLength(2);
    expect(r.recent[0]).toEqual({
      id: "c1", status: "open", severity: "critical",
      opened_at: "2026-12-27T03:00:00Z", resolved_at: null, breached: true,
    });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(JSON.stringify(r)).not.toContain("updates.example");
  });
  it("off by default: unconfigured feed reads disabled, zeroed totals stay honest", () => {
    const m = updaterMobileSummary({ enabled: false }, {});
    expect(m).toMatchObject({ enabled: false, host_configured: false, cases_total: 0, cases_open: 0 });
  });
  it("wiring: controller, OpenAPI, web schema/hooks/panels, mock and relations-map carry both surfaces", () => {
    const root = join(__dirname, "..", "..", "..");
    const read = (f: string) => readFileSync(join(root, f), "utf8");
    const ctl = read("apps/api/src/settings/updater-marketplace-remote.controller.ts");
    expect(ctl).toContain("updater/mobile-summary");
    expect(ctl).toContain("updater/report-center");
    const svc = read("apps/api/src/settings/updater-marketplace-remote.service.ts");
    expect(svc).toContain("updaterMobileSummary");
    expect(svc).toContain("updaterReportCenter");
    expect(svc).toContain("support_cases");
    const oa = read("contracts/openapi.yaml");
    expect(oa).toContain("/settings/updater/mobile-summary");
    expect(oa).toContain("/settings/updater/report-center");
    const schema = read("apps/web/src/api/schema.d.ts");
    expect(schema).toContain("getUpdaterMobileSummary");
    expect(schema).toContain("getUpdaterReportCenter");
    const hooks = read("apps/web/src/api/updaterRemote.ts");
    expect(hooks).toContain("useUpdaterMobileSummary");
    expect(hooks).toContain("useUpdaterReportCenter");
    expect(read("apps/web/src/pages/ReportCenter.tsx")).toContain("UpdaterReportPanel");
    expect(read("apps/web/src/components/mobile/MobileRoleInterfaces.tsx")).toContain("UpdaterMobilePanel");
    const mock = read("apps/web/src/mocks/handlers.settings.ts");
    expect(mock).toContain("updater/mobile-summary");
    expect(mock).toContain("updater/report-center");
    expect(read("apps/web/src/mocks/realApi.ts")).toContain("/settings/updater/mobile-summary");
    const rel = read("docs/reference/relations-map.md");
    expect(rel).toContain("updater/mobile-summary");
    expect(rel).toContain("updater/report-center");
  });
});

import { UPDATER_PACKAGE, updaterDeliveryStatus } from "../src/settings/updater-surfaces";
describe("updater package audit completion", () => {
  it("tab/settings/report/outbox OFF and delivery DLQ status", () => {
    expect(UPDATER_PACKAGE.defaultEnabled).toBe(false);
    expect(UPDATER_PACKAGE.outbox).toBe("automation_event_outbox");
    expect(updaterDeliveryStatus(200, 1)).toBe("done");
    expect(updaterDeliveryStatus(503, 1)).toBe("pending");
    expect(updaterDeliveryStatus(400, 1)).toBe("dead");
    expect(updaterDeliveryStatus(503, 5)).toBe("dead");
  });
});
