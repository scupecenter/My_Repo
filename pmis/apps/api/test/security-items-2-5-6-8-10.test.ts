import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PMO14_BENEFITS_DEFAULTS, PMO14_READINESS_DEFAULTS } from "../src/pmo14/pmo14-defaults";
import { aiActionHardDeny } from "../src/ai/ai-actions.rules";
import { portalMayCall } from "../src/auth/guest-routes";
import {
  flushDecision, normalizePortalSettings, portalFeatureOn, relatedInScope, relatedKindVisible,
} from "../src/contractors/portal.rules";
import { hasForbiddenLabelField, printableLabel, scanTarget } from "../src/qr/qr-labels.rules";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const mig = read("../prisma/migrations/999987_security_rls_cursor_portal_matrix/migration.sql");
const mirror = read("../../../db/sql/999987_security_rls_cursor_portal_matrix.sql");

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

  it("item 8: app-readable USING(true) replaced by signed actor/job + scope, mirror identical", () => {
    expect(mirror).toBe(mig);
    // App-readable is judged by policy roles, so owner-only doors are preserved
    // with their exact roles instead of being widened to the app role by name.
    expect(mig).toContain("pg_policy");
    expect(mig).toContain("polroles");
    expect(mig).toContain("pg_get_expr(pol.polqual, pol.polrelid) = 'true'");
    // Signed context only: app_begin (0069) never sets app.user_id/app.job_name
    // and the app role can set those unsigned settings itself.
    expect(mig).toContain("public.app_actor()");
    expect(mig).toContain("public.app_project_job_context()");
    expect(mig).toContain("public.app_is_seeding()");
    expect(mig).not.toContain("current_setting('app.user_id'");
    expect(mig).not.toContain("current_setting('app.job_name'");
    expect(mig).not.toContain("app.automation_emit");
    // Project/site scope follows the isolation setting; region is always on.
    expect(mig).toContain("public.app_project_visible(project_id)");
    expect(mig).toContain("public.app_site_project_visible(site_id)");
    expect(mig).toContain("public.app_project_isolation_on()");
    expect(mig).toContain("public.app_region_check(region_id)");
    expect(mig).toContain("public.app_contract_scope_visible(contract_id)");
    expect(mig).toContain("public.identity_assignment_visible(assignment_id)");
    // Exactly the 39 sensitive tables carry a named scope; the rest are
    // actor-or-signed-job-or-seeding (reference/settings).
    const sensitive = [...mig.matchAll(/\('([a-z_][a-z0-9_]*)',\s*'(?:project|site|project_site|region|project_ref|site_ref|project_ref_site_ref|construction|construction_hse|contract|contract_site_label|assignment|attachment_region|admin|actor)'\)/g)].map((m) => m[1]);
    expect(sensitive).toHaveLength(39);
    expect(new Set(sensitive).size).toBe(39);
    for (const t of ["baseline_versions", "pmo_contracts", "pmo_contract_amendments",
      "attachments", "search_index_entries", "user_role_assignment_projects", "durable_jobs"]) {
      expect(sensitive, t).toContain(t);
    }
    const guard = read("../../../tools/check-rls.mjs");
    expect(guard).toContain("USING (true) read polic");
    expect(guard).toContain("dir >= '999987'");
    expect(guard).toContain("unsigned");
  });

  it("item 6: cursor door keeps the same visibility and bounds the page", () => {
    expect(mig).toContain("project_register_links_page");
    expect(mig).toContain("next_cursor");
    expect(mig).toContain("LEAST(GREATEST(coalesce(p_limit, 50), 1), 200)");
    expect(read("../src/projects/project-links.controller.ts")).toContain("register-links/page");
  });

  it("item 10 (behavioural): contractor A sees none of contractor B, on every surface", () => {
    // API/portal scope: a row is visible only inside the caller's live
    // assignment scope; same-company membership alone shows nothing, and a
    // second company's rows never enter the first company's scope.
    const scopeA = { task_ids: ["task-a"], order_ids: ["order-a"] };
    const empty = { task_ids: [] as string[], order_ids: [] as string[] };
    const rowB = { group: "register", kind: "invoice" as const, id: "inv-b", task_id: "task-b", order_ref: "order-b" };
    const rowA = { group: "register", kind: "invoice" as const, id: "inv-a", task_id: "task-a", order_ref: "order-a" };
    expect(relatedInScope(rowA, scopeA)).toBe(true);
    expect(relatedInScope(rowB, scopeA)).toBe(false);
    expect(relatedInScope(rowA, empty)).toBe(false);
    expect(relatedInScope({ group: "task", kind: "task", id: "task-b" }, scopeA)).toBe(false);
    // Attachments/finance kinds stay hidden until their switch is on, even
    // with the portal master switch on; everything is off by default.
    const off = normalizePortalSettings({});
    expect(portalFeatureOn(off, "documents_enabled")).toBe(false);
    expect(relatedKindVisible("invoice", off)).toBe(false);
    const on = normalizePortalSettings({ enabled: true, related_enabled: true, documents_enabled: true });
    expect(portalFeatureOn(on, "documents_enabled")).toBe(true);
    expect(relatedKindVisible("invoice", on)).toBe(true);
    expect(relatedKindVisible("ipc", on)).toBe(false);
    // Mobile offline flush: no live assignment, suspension or a portal that
    // is off each refuse the flush; only the fully live state allows it.
    const live = {
      settings: normalizePortalSettings({ enabled: true, offline_enabled: true }),
      memberStatus: "active" as const, companySuspended: false,
      hasActiveAssignment: true, today: "2026-12-26",
    };
    expect(flushDecision(live)).toEqual({ allowed: true });
    expect(flushDecision({ ...live, hasActiveAssignment: false }))
      .toEqual({ allowed: false, reason: "no_active_assignment" });
    expect(flushDecision({ ...live, memberStatus: null }))
      .toEqual({ allowed: false, reason: "not_a_member" });
    expect(flushDecision({ ...live, companySuspended: true }))
      .toEqual({ allowed: false, reason: "company_suspended" });
    expect(flushDecision({ ...live, settings: off }))
      .toEqual({ allowed: false, reason: "portal_off" });
    // Ask/AI: external roles are hard-denied whatever capability they name,
    // and a payload smuggling a contractor leader is denied for insiders too.
    for (const role of ["contractor", "contractor_team_leader", "vendor", "supplier", "guest_access"]) {
      expect(aiActionHardDeny({ capability: "task.create_draft", roles: [role] }), role).not.toBeNull();
    }
    expect(aiActionHardDeny({ capability: "task.create_draft", guest: true })).not.toBeNull();
    expect(aiActionHardDeny({
      capability: "task.create_draft", roles: ["project_manager"],
      payload: { contractor_team_leader: "user-b" },
    })).not.toBeNull();
    // QR: a printed label never carries price/contact/credential fields, and
    // a scanned value that is not a full token resolves to nothing.
    const label = printableLabel({
      id: "l1", entity_type: "site", entity_id: "s1", code: "S1", name: "Site",
      status: "active", generation: 1, label_size: "small", include_name: false,
      scan_path: null, target_path: "/sites/s1",
      price: 10, phone: "000", contractor_id: "company-b",
    });
    expect(label).not.toHaveProperty("price");
    expect(label).not.toHaveProperty("phone");
    expect(label).not.toHaveProperty("contractor_id");
    expect(label.name).toBeNull();
    expect(hasForbiddenLabelField({ price: 10 })).toBe(true);
    expect(hasForbiddenLabelField({ code: "S1" })).toBe(false);
    expect(scanTarget("company-b")).toBeNull();
    expect(scanTarget("/qr/not-a-token")).toBeNull();
    // Route lock: a portal account may call its own portal door and nothing
    // internal (finance, documents, registers, Ask, admin) by any method.
    expect(portalMayCall("GET", "/portal/tasks")).toBe(true);
    for (const path of ["/portal/admin", "/finance-hub", "/documents", "/registers/invoices",
      "/ask", "/ai/ask", "/projects", "/warehouse/items"]) {
      expect(portalMayCall("GET", path), path).toBe(false);
      expect(portalMayCall("POST", path), path).toBe(false);
    }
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
