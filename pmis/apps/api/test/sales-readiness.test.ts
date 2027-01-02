import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activateLicenseSchema,
  auditExportResponseSchema,
  auditExportVerifyResponseSchema,
  licenseResponseSchema,
  salesReadinessStatusSchema,
  salesProtectionSettingsSchema,
  verifyLicenseSchema,
  salesUpdateTrustSettingsSchema,
  slaResponseSchema,
  supportCaseSchema,
} from "../src/sales-readiness/sales-readiness.schema";

/**
 * PMO bundle J-5 (migrations 9960-9965): the sales-readiness API (installer, license, setup wizard,
 * backup/restore, audit export, support/SLA). Pure checks, no database: the service is a thin wrapper
 * over the guarded database writers, and the migrations carry the logic. The checks pin the contract:
 * every migration has its byte-identical db/sql mirror, every table is FORCE RLS with the backstop
 * trigger and definer-only writes, the license key is hashed and never stored, there is no
 * subscription/billing/metering and no project cap anywhere, and C-05/C-07/C-08/C-17 stay deferred.
 */
const root = join(__dirname, "..", "..", "..");
const src = (f: string) => readFileSync(join(root, "apps", "api", "src", "sales-readiness", f), "utf8");
const svc = src("sales-readiness.service.ts");
const ctl = src("sales-readiness.controller.ts");
const schema = src("sales-readiness.schema.ts");
const mig = (n: string) =>
  readFileSync(join(root, "apps", "api", "prisma", "migrations", n, "migration.sql"), "utf8");
const mirror = (n: string) => readFileSync(join(root, "db", "sql", `${n}.sql`), "utf8");
const openapi = readFileSync(join(root, "contracts", "openapi.yaml"), "utf8");
const schemaDts = readFileSync(join(root, "apps", "web", "src", "api", "schema.d.ts"), "utf8");
const prisma = readFileSync(join(root, "apps", "api", "prisma", "schema.prisma"), "utf8");
const appModule = readFileSync(join(root, "apps", "api", "src", "app.module.ts"), "utf8");
const pmoArea = readFileSync(join(root, "apps", "api", "src", "pmo", "pmo-area.providers.ts"), "utf8");
const dbDoor = readFileSync(join(root, "apps", "api", "src", "platform", "db-door.ts"), "utf8");
const settingsTsx = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "Settings.tsx"), "utf8");
const handover = readFileSync(join(root, "HANDOVER.md"), "utf8");
const dataReset = readFileSync(join(root, "docs", "ops", "data-reset.md"), "utf8");
const spec = readFileSync(join(root, "docs", "specs", "pmo-bundle-j5-sales-readiness.md"), "utf8");

const MIGRATIONS = [
  "9960_installer_upgrade_rollback",
  "9961_license_activation",
  "9962_setup_wizard",
  "9963_backup_restore",
  "9964_audit_export",
  "9965_support_sla",
];

const statusSample = {
  installation: {
    installed_version: "0.15.9965",
    installed_at: "2026-12-11T00:00:00.000Z",
    runs: 1,
    last_run: {
      kind: "upgrade",
      from_version: "0.15.9611",
      to_version: "0.15.9965",
      status: "ok",
      backup_ref: "/var/backups/sham/pre-update/sham-20261211.dump",
      recorded_at: "2026-12-11T00:00:00.000Z",
    },
    upgrade_script: "tools/install/update.sh",
    rollback_script: "tools/install/rollback.sh",
    pre_update_backup_script: "tools/install/pre-update-backup.sh",
  },
  license: {
    activated: true,
    status: "active",
    issued_to: "Acme Construction",
    expires_at: null,
    activated_at: "2026-12-11T00:00:00.000Z",
    fingerprint_prefix: "a1b2c3d4",
    expiry_reminder_days: 30,
  },
  setup: {
    steps: [
      { step: "domain", status: "done", choice: "pmis.acme.example", detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
      { step: "branding", status: "done", choice: null, detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
      { step: "identity", status: "done", choice: "m365_sso", detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
      { step: "mfa", status: "done", choice: "enforced", detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
      { step: "license", status: "done", choice: "activated", detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
      { step: "backup", status: "pending", choice: null, detail: null, updated_at: "2026-12-11T00:00:00.000Z" },
    ],
    completed_at: null,
    required_done: true,
    required_steps: ["domain", "branding", "identity", "mfa"],
    consumed_settings: { client_branding: null, client_trial: null, commercial_checklist: null, migration_import: null, backup_drive_upload_enabled: null, backup_drive_keep_copies: null },
    project_limit: null,
  },
  backups: {
    last_success: { at: "2026-12-11T02:05:00.000Z", mode: "full", type: "full" },
    runs: 2,
    restores: 0,
    drills: 1,
    retention_days: 365,
    require_before_restore: true,
  },
  audit: { exports: 1, seals: 1, last_seal_at: "2026-12-11T00:00:00.000Z" },
  support: { default_plan: "standard", open_cases: 1, breached_cases: 0 },
  sales_settings: {
    version: 0,
    items: [{ key: "sales.backup.retention_days", kind: "int", value: 365, is_set: false }],
  },
};

describe("sales readiness (PMO bundle J-5)", () => {
  it("every migration has its byte-identical db/sql mirror", () => {
    for (const m of MIGRATIONS) {
      expect(mig(m)).toBe(mirror(m));
    }
  });

  it("every migration is additive, FORCE RLS with the backstop trigger, definer-owned, and audited", () => {
    for (const m of MIGRATIONS) {
      const sql = mig(m);
      expect(sql).toContain("SELECT set_config('app.region_ids', '*', true);");
      expect(sql).toContain("FORCE ROW LEVEL SECURITY");
      expect(sql).toContain("EXECUTE FUNCTION public.wf_backstop()");
      expect(sql).toContain("OWNER TO pmis_definer");
      expect(sql).toContain("REVOKE ALL ON FUNCTION");
      expect(sql).toContain("GRANT EXECUTE ON FUNCTION");
      expect(sql).toContain("log_audit_write(");
      expect(sql).not.toMatch(/DROP TABLE|DROP DATABASE|TRUNCATE /i);
    }
    expect(mig("9960_installer_upgrade_rollback")).toContain("installer_run_record");
    expect(mig("9961_license_activation")).toContain("license_activate");
    expect(mig("9962_setup_wizard")).toContain("setup_complete");
    expect(mig("9963_backup_restore")).toContain("backup_restore_request");
    expect(mig("9964_audit_export")).toContain("audit_log_export");
    expect(mig("9965_support_sla")).toContain("support_case_open");
  });

  it("the installer builds on the existing scripts and never runs an upgrade itself", () => {
    const sql = mig("9960_installer_upgrade_rollback");
    expect(sql).toContain("tools/install/update.sh");
    expect(sql).toContain("tools/install/rollback.sh");
    expect(sql).toContain("tools/install/pre-update-backup.sh");
    expect(svc).toContain("installer_record_run(");
    expect(svc).not.toMatch(/execFile|spawn|execSync|git pull/);
  });

  it("the license stores only the fingerprint, never the key, and has no billing or metering", () => {
    const sql = mig("9961_license_activation");
    const table = sql.slice(sql.indexOf("CREATE TABLE public.installation_licenses"), sql.indexOf(");", sql.indexOf("CREATE TABLE public.installation_licenses")) + 2);
    expect(table).not.toMatch(/subscription|billing|metering|usage|seat|project_cap/i);
    expect(table).toContain("key_fingerprint char(64)");
    expect(sql).toContain("64 hex characters");
    expect(svc).toContain('createHash("sha256")');
    expect(svc).toContain("license_activate(");
    expect(svc).toContain('createHash("sha256").update(b.key, "utf8")');
    expect(schema).toContain("WORKSPACE-");
    const parsed = activateLicenseSchema.safeParse({
      key: "workspace-ab12-cd34-ef56-gh78",
      issued_to: "Acme",
      expires_at: null,
      reason: "Activation at install.",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.key).toBe("WORKSPACE-AB12-CD34-EF56-GH78");
    expect(activateLicenseSchema.safeParse({ key: "not-a-key", issued_to: "Acme", reason: "x".repeat(10) }).success).toBe(false);
    const key = "WORKSPACE-AB12-CD34-EF56-GH78";
    const fp = createHash("sha256").update(key, "utf8").digest("hex");
    expect(fp).toHaveLength(64);
    expect(fp).not.toContain("SHAM");
  });

  it("there is no project cap anywhere: the wizard records no project limit and the license caps nothing", () => {
    expect(mig("9962_setup_wizard")).toContain("'project_limit', NULL");
    expect(mig("9962_setup_wizard")).toContain("no project-count step");
    expect(mig("9961_license_activation")).toContain("no project, site or user cap");
    expect(statusSample.setup.project_limit).toBeNull();
  });

  it("the setup wizard builds on the existing identity backends and does not rebuild them", () => {
    const sql = mig("9962_setup_wizard");
    expect(sql).toContain("8109");
    expect(sql).not.toMatch(/CREATE TABLE .*sso|CREATE TABLE .*scim|CREATE TABLE .*saml/i);
    expect(sql).toContain("setup_complete(");
    expect(svc).toContain("setup_record_step(");
    expect(svc).toContain("setup_complete(");
    expect(sql).toContain("client.branding");
    expect(sql).toContain("client.commercial_checklist");
    expect(sql).toContain("backup.drive_upload_enabled");
  });

  it("backup/restore builds on the existing server backup and the restore needs a fresh backup first", () => {
    const sql = mig("9963_backup_restore");
    expect(sql).toContain("backup_ok");
    expect(sql).toContain("db-backup");
    expect(sql).toContain("require_before_restore");
    expect(sql).toContain("db-restore.sh");
    expect(svc).toContain("backup_request_restore(");
    expect(svc).toContain("backup_record_drill(");
  });

  it("the audit export is sealed with one shared hash, capped, and verifiable", () => {
    const sql = mig("9964_audit_export");
    expect(sql).toContain("audit_log_id_range_hash(");
    expect(sql).toContain("digest(");
    expect(sql).toContain("5000");
    expect(sql).toContain("31 days");
    expect(sql).toContain("audit_log_export_verify(");
    expect(sql).toContain("audit_log_seal(");
    expect(svc).toContain("audit_log_export(");
    expect(svc).toContain("audit_log_export_verify(");
    expect(svc).toContain("audit_log_seal(");
  });

  it("support cases carry SLA due times from the plan and only the allowed moves", () => {
    const sql = mig("9965_support_sla");
    expect(sql).toContain("support_case_open(");
    expect(sql).toContain("support_case_set_status(");
    expect(sql).toContain("resolved_at");
    expect(sql).toContain("breached");
    expect(sql).toContain("0.15.9965");
    expect(svc).toContain("support_sla_save(");
    expect(svc).toContain("support_case_open(");
  });

  it("the controller exposes the whole surface, and revoke + restore-request need a fresh step-up", () => {
    expect(ctl).toContain(`@Controller("sales-readiness")`);
    for (const route of [
      `@Get("status")`, `@Get("installation/runs")`, `@Post("installation/runs")`,
      `@Get("license")`, `@Post("license/activate")`, `@Post("license/revoke")`,
      `@Get("setup")`, `@Post("setup/step")`, `@Post("setup/complete")`,
      `@Get("backups")`, `@Post("backups/record")`, `@Post("backups/:id/drill")`,
      `@Post("backups/:id/restore-request")`,
      `@Get("audit/exports")`, `@Post("audit/export")`, `@Post("audit/exports/:id/verify")`, `@Post("audit/seal")`,
      `@Get("support/sla")`, `@Put("support/sla/:plan")`,
      `@Get("support/cases")`, `@Post("support/cases")`, `@Patch("support/cases/:id")`,
    ]) expect(ctl).toContain(route);
    expect(svc).toContain("stepUp.require(auth)");
    expect(svc).toContain('requireAdmin("admin.settings", "view")');
    expect(svc).not.toContain("process.env");
  });

  it("the response schemas accept the DTOs and reject anything extra", () => {
    expect(salesReadinessStatusSchema.safeParse(statusSample).success).toBe(true);
    expect(salesReadinessStatusSchema.safeParse({ ...statusSample, extra: 1 }).success).toBe(false);
    expect(licenseResponseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000001", key_fingerprint: "a".repeat(64),
      issued_to: "Acme", issued_at: "2026-12-11T00:00:00.000Z", expires_at: null,
      status: "active", activated_at: "2026-12-11T00:00:00.000Z", activated_by: null,
      revoked_at: null, revoke_reason: null,
    }).success).toBe(true);
    expect(auditExportResponseSchema.safeParse({
      export_id: "00000000-0000-0000-0000-000000000001",
      since: "2026-12-01T00:00:00.000Z", until: "2026-12-11T00:00:00.000Z", format: "json",
      row_count: 1, sha256: "b".repeat(64),
      rows: [{ id: 1, at: "2026-12-05T00:00:00.000Z", actor_id: null, action: "license_activate", entity_type: "installation_license", entity_id: "x", reason: "Activation.", before: null, after: { status: "active" } }],
    }).success).toBe(true);
    expect(auditExportVerifyResponseSchema.safeParse({
      export_id: "00000000-0000-0000-0000-000000000001", matches: true,
      stored_sha256: "b".repeat(64), recomputed_sha256: "b".repeat(64), stored_row_count: 1, row_count: 1,
    }).success).toBe(true);
    expect(slaResponseSchema.safeParse({
      default_plan: "standard",
      policies: [{
        plan: "standard", response_hours_critical: 4, response_hours_high: 8, response_hours_medium: 24, response_hours_low: 72,
        resolution_hours_critical: 24, resolution_hours_high: 72, resolution_hours_medium: 120, resolution_hours_low: 240,
        business_hours: "Sun-Thu 08:00-17:00", channels: ["in_app", "email"], updated_at: "2026-12-11T00:00:00.000Z",
      }],
    }).success).toBe(true);
    expect(supportCaseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000001", title: "Install fails", severity: "high", status: "open",
      description: null, response_due_at: "2026-12-11T08:00:00.000Z", resolution_due_at: "2026-12-14T00:00:00.000Z",
      opened_at: "2026-12-11T00:00:00.000Z", opened_by: null, resolved_at: null, breached: false,
    }).success).toBe(true);
  });

  it("the sales settings group holds the seven new keys, all int or bool", () => {
    const keys = [
      "sales.license.expiry_reminder_days",
      "sales.setup.show_wizard",
      "sales.backup.retention_days",
      "sales.backup.require_before_restore",
      "sales.audit.export_retention_days",
      "sales.audit.seal_interval_hours",
    ];
    const all = MIGRATIONS.map((m) => mig(m)).join("\n");
    for (const k of keys) expect(all).toContain(`"key": "${k}"`);
    expect(all).toContain('"group": "sales"');
  });

  it("the deferred items stay deferred and C-11/C-13 stay verification items, not claims", () => {
    expect(spec).toContain("C-05");
    expect(spec).toContain("C-07");
    expect(spec).toContain("C-08");
    expect(spec).toContain("C-17");
    expect(spec).toContain("deferred");
    expect(spec).toContain("C-11 and C-13 are documented verification items, not claims");
    expect(ctl).not.toMatch(/trial|white.label|marketplace/i);
    expect(svc).not.toMatch(/trial|white.label|marketplace/i);
  });

  it("the wiring is complete: module, contract, schema, settings page, handover, data reset", () => {
    // Wired through the PMO area provider list (app.module import ceiling),
    // spread into app.module at the bundle position.
    expect(pmoArea).toContain("SalesReadinessController");
    expect(pmoArea).toContain("SalesReadinessService");
    expect(appModule).toContain("...PMO_BUNDLE_CONTROLLERS");
    expect(appModule).toContain("...PMO_BUNDLE_PROVIDERS");
    for (const n of ["9960", "9961", "9962", "9963", "9964", "9965"]) {
      expect(openapi).toContain(`0.15.${n}`);
    }
    expect(prisma).toContain("model Installation ");
    expect(prisma).toContain("model InstallerRun ");
    expect(prisma).toContain("model InstallationLicense ");
    expect(prisma).toContain("model InstallationSetupStep ");
    expect(prisma).toContain("model InstallationBackup ");
    expect(prisma).toContain("model InstallationRestore ");
    expect(prisma).toContain("model InstallationAuditExport ");
    expect(prisma).toContain("model InstallationAuditSeal ");
    expect(prisma).toContain("model SupportSlaPolicy ");
    expect(prisma).toContain("model SupportCase ");
    expect(prisma).toContain("model SupportCaseEvent ");
    expect(openapi).toContain("/sales-readiness/status");
    expect(openapi).toContain("/sales-readiness/license/activate");
    expect(schemaDts).toContain("SalesReadinessStatus");
    expect(schemaDts).toContain("/sales-readiness/status");
    expect(settingsTsx).toContain("SalesReadinessSettings");
    expect(settingsTsx).toContain("sales");
    expect(handover).toContain("9965");
    for (const t of ["installation", "installer_runs", "installation_licenses", "installation_setup_steps",
      "installation_backups", "installation_restores", "installation_audit_exports", "installation_audit_seals",
      "support_sla_policies", "support_cases", "support_case_events"]) {
      expect(dataReset).toContain(`| ${t} |`);
      expect(prisma).toContain(t);
    }
  });

  it("license entitlements (9966) state projects every column it orders by", () => {
    const sql = mig("9966_license_entitlements_support");
    expect(sql).toBe(mirror("9966_license_entitlements_support"));
    const state = sql.slice(
      sql.indexOf("CREATE OR REPLACE FUNCTION public.license_entitlements_json()"),
      sql.indexOf("-- Is a module licensed?"));
    // The offline_packages aggregate orders by p.created_at, so the subquery
    // projection must carry created_at or the whole entitlements read fails
    // at call time (plpgsql does not validate the column at creation).
    const offline = state.slice(state.indexOf("'offline_packages'"));
    expect(offline).toContain("jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC)");
    expect(offline).toMatch(/SELECT id, package_ref,[\s\S]*\bcreated_at\b[\s\S]*FROM public\.offline_packages/);
    expect(svc).toContain("license_entitlements_json()");
  });

  it("signed-update trust (9967) guards verified/applied packages and refuses downgrades by default", () => {
    const sql = mig("9967_signed_update_trust");
    expect(sql).toBe(mirror("9967_signed_update_trust"));
    expect(sql).toContain("SELECT set_config('app.region_ids', '*', true);");
    expect(sql).toContain("'sales.update_trust'");
    expect(sql).toContain('{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}');
    expect(sql).toContain("admin_set_sales_update_trust_settings(");
    expect(sql).toContain("sales_update_trust_settings_state()");
    expect(sql).toContain("settings_etag('sales.update_trust')");
    expect(sql).toContain("sales_update_trust_settings_update");
    expect(sql).toContain("sales_update_trust_guard(");
    expect(sql).toContain("b_update_trust_guard");
    expect(sql).toContain("sales_version_cmp(");
    expect(sql).toContain("sales_update_rejected");
    expect(sql).toContain("notify_emit(");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("OWNER TO pmis_definer");
    expect(sql).toContain("log_audit_write(");
    expect(sql).not.toMatch(/DROP TABLE|DROP DATABASE|TRUNCATE /i);
    expect(openapi).toContain("0.15.9967");
    expect(openapi).toContain("/sales-readiness/update-trust/settings");
    expect(ctl).toContain(`@Get("update-trust/settings")`);
    expect(ctl).toContain(`@Put("update-trust/settings")`);
    expect(svc).toContain("admin_set_sales_update_trust_settings(");
    const parsed = salesUpdateTrustSettingsSchema.safeParse({
      require_signed_updates: true, trusted_key_fingerprint: "A".repeat(64),
      allow_downgrade: false, notify_on_reject: true, key_rotation_note: "",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.trusted_key_fingerprint).toBe("a".repeat(64));
    expect(salesUpdateTrustSettingsSchema.safeParse({
      require_signed_updates: true, trusted_key_fingerprint: "not-a-fingerprint",
      allow_downgrade: false, notify_on_reject: true, key_rotation_note: "",
    }).success).toBe(false);
  });

  it("signed-license protection (9968) gates new use only, with no kill-key", () => {
    const sql = mig("9968_signed_license_protection");
    expect(sql).toBe(mirror("9968_signed_license_protection"));
    expect(sql).toContain("SELECT set_config('app.region_ids', '*', true);");
    expect(sql).toContain("'sales.protection'");
    expect(sql).toContain('{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}');
    for (const fn of ["admin_set_sales_protection_settings(", "sales_protection_settings_state()",
      "license_import_signed(", "license_signed_state()", "license_gate_check(", "license_module_gate(",
      "protection_record_event(", "protection_status_json()", "sales_protection_expiry_notify()"]) {
      expect(sql).toContain(fn);
    }
    expect(sql).toContain("settings_etag('sales.protection')");
    expect(sql).toContain("sales_protection_settings_update");
    expect(sql).toContain("CREATE TABLE public.protection_events");
    expect(sql).toContain("b_protection_seat_guard");
    expect(sql).toContain("b_signed_license_guard");
    expect(sql).toContain("sales_license_rejected");
    expect(sql).toContain("sales_license_imported");
    expect(sql).toContain("sales_protection_gate_refused");
    expect(sql).toContain("notify_emit(");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("OWNER TO pmis_definer");
    expect(sql).toContain("log_audit_write(");
    expect(sql).toContain("no kill-key");
    expect(sql).not.toMatch(/DROP TABLE|DROP DATABASE|TRUNCATE /i);
    expect(openapi).toContain("0.15.9968");
    expect(openapi).toContain("/sales-readiness/protection");
    expect(openapi).toContain("/sales-readiness/protection/settings");
    expect(openapi).toContain("/sales-readiness/license/import-signed");
    expect(ctl).toContain(`@Get("protection")`);
    expect(ctl).toContain(`@Put("protection/settings")`);
    expect(ctl).toContain(`@Post("license/import-signed")`);
    expect(svc).toContain("license_import_signed(");
    expect(svc).toContain("verifySignedLicense(");
    expect(svc).toContain("protection_record_event('license_rejected'");
    expect(prisma).toContain("model ProtectionEvent");
    expect(prisma).toContain("protection_events");
    expect(dataReset).toContain("| protection_events |");
    const parsed = salesProtectionSettingsSchema.safeParse({
      enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, enforce_installation_binding: true, require_installation_binding: false, warn_days: 30, notify_on_reject: true, notify_on_gate: true,
      notify_on_import: true, notify_license_expiry: true, integrity_status: "unknown",
      integrity_detail: "", integrity_checked_at: null,
    });
    expect(parsed.success).toBe(true);
    expect(salesProtectionSettingsSchema.safeParse({
      enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, warn_days: 400, notify_on_reject: true, notify_on_gate: true,
      notify_on_import: true, notify_license_expiry: true, integrity_status: "unknown",
      integrity_detail: "", integrity_checked_at: null,
    }).success).toBe(false);
  });

  it("license completion (9981): signed is the activation, verify first, expiry switch, setup step", () => {
    const sql = mig("202701021342_license_completion");
    expect(sql).toBe(mirror("202701021342_license_completion"));
    expect(sql).toContain("signed_license_required");
    expect(sql).toContain("license_expiry_job_set(boolean,text)");
    expect(sql).toContain("license_expiry_job_update");
    expect(sql).toContain("seats_used')::int, 0) = 0"); // bootstrap first user never refused
    expect(sql).not.toMatch(/DROP TABLE|DROP DATABASE|TRUNCATE /i);
    // Text key refused while require_signed_license is on, in service and database.
    expect(svc).toContain("A text key alone does not activate");
    expect(svc).toContain("verifyLicense(");
    // Settings is the only vendor-key source: no environment/file fallback, so
    // disabling or wiping the key in Settings actually stops verification.
    expect(svc).not.toContain("loadVendorPublicKey");
    expect(svc).not.toContain("SHAM_VENDOR_PUBLIC_KEY");
    expect(svc).toContain("license_expiry_job_set(");
    expect(ctl).toContain(`@Post("license/verify")`);
    expect(ctl).toContain(`@Put("license/expiry-job")`);
    expect(openapi).toContain("/sales-readiness/license/verify");
    expect(openapi).toContain("/sales-readiness/license/expiry-job");
    expect(schemaDts).toContain("SalesLicenseVerifyResult");
    // Verify schema: key, document, or both; never empty, never a secret stored.
    expect(verifyLicenseSchema.safeParse({ key: "WORKSPACE-AAAA-BBBB-CCCC-DDDD" }).success).toBe(true);
    expect(verifyLicenseSchema.safeParse({ document: { payload: {}, signature: "x" } }).success).toBe(true);
    expect(verifyLicenseSchema.safeParse({}).success).toBe(false);
    expect(verifyLicenseSchema.safeParse({ key: "not-a-key" }).success).toBe(false);
    // Web: hidden key field, verify buttons, expiry switch, real setup license step.
    const ui = readFileSync(join(root, "apps", "web", "src", "pages", "settings", "SalesReadinessSettings.tsx"), "utf8");
    expect(ui).toContain('name="key" type="password" autoComplete="off"');
    expect(ui).toContain('data-testid="sales-license-verify"');
    expect(ui).toContain('data-testid="sales-protection-verify"');
    expect(ui).toContain('data-testid="sales-license-expiry-job"');
    expect(ui).toContain('data-testid="sales-setup-license"');
    expect(ui).toContain("importSigned.mutateAsync");
    const activation = readFileSync(join(root, "apps", "api", "src", "settings", "activation.service.ts"), "utf8");
    expect(activation).toContain("stepUp.require(auth)");
    expect(activation).toContain("confirm_replace");
    expect(activation).toContain("REPLACE_WITH");
  });

  it("the signed update is bound to its commit and the module gate is wired (8306)", () => {
    const update = readFileSync(join(root, "tools", "install", "update.sh"), "utf8");
    const verify = readFileSync(join(root, "tools", "install", "verify-update-package.sh"), "utf8");
    const sign = readFileSync(join(root, "tools", "vendor", "sign-update-package.sh"), "utf8");
    const guard = src("license-module.guard.ts");
    // Signing requires the full commit, verification requires it in the
    // signed manifest, and update.sh fast-forwards to exactly that commit.
    expect(sign).toContain("--commit");
    expect(verify).toContain("commit is not a full 40-hex git commit");
    expect(update).toContain('git merge --ff-only "$PACKAGE_COMMIT"');
    expect(update).toContain('git merge-base --is-ancestor "$PACKAGE_COMMIT" "origin/$BRANCH"');
    expect(update).not.toContain("reset --hard");
    // The global guard asks the non-raising gate check (9968) and answers
    // 403 itself; every PMO/Connect feature route is judged through the one
    // central route map, so no undecorated side path exists.
    expect(guard).toContain("license_gate_check('module'");
    expect(guard).toContain("license_module_not_licensed");
    expect(guard).toContain("licenseModuleForPath(");
    expect(appModule).toContain("APP_GUARD, useClass: LicenseModuleGuard");
    // The placeholder public key stays a placeholder: no real key material.
    const pub = readFileSync(join(root, "tools", "install", "trusted-update-key.pub"), "utf8");
    expect(pub).toContain("REPLACE_WITH_VENDOR_ED25519_PUBLIC_KEY_PEM");
    expect(pub).not.toContain("BEGIN PUBLIC KEY");
    expect(pub).not.toContain("PRIVATE KEY");
  });
});


describe("sales readiness audit fixes (live database)", () => {
  it("a forged signed-license import answers 422 and the protection event, audit row and notification persist", async () => {
    const { startApp, superDb, adminApi } = await import("./helpers");
    const app = await startApp();
    const db = await superDb();
    try {
      const { admin, api } = await adminApi(app, db);
      const count = async (sql: string, params: unknown[] = []) =>
        Number((await db.query(sql, params)).rows[0].n);
      const eventsBefore = await count(
        "SELECT count(*) AS n FROM protection_events WHERE kind = 'license_rejected' AND actor_id = $1",
        [admin.id],
      );
      const noticesBefore = await count(
        "SELECT count(*) AS n FROM notifications WHERE kind = 'sales_license_rejected' AND user_id = $1",
        [admin.id],
      );
      const res = await api.call("post", "/sales-readiness/license/import-signed", {
        document: {
          payload: {
            license_id: "FORGED-3912",
            issued_to: "Forged Import Test",
            edition: "enterprise",
            seat_limit: 9999,
            modules: ["pmo"],
            issued_at: null,
            expires_at: null,
            grace_days: 30,
          },
          signature: Buffer.from("forged-signature").toString("base64"),
        },
        reason: "audit fix live test: forged import must be recorded",
      });
      expect(res.status).toBe(422);
      const eventsAfter = await count(
        "SELECT count(*) AS n FROM protection_events WHERE kind = 'license_rejected' AND actor_id = $1",
        [admin.id],
      );
      expect(eventsAfter).toBe(eventsBefore + 1);
      const auditAfter = await count(
        "SELECT count(*) AS n FROM audit_log WHERE action = 'protection_license_rejected' AND actor_id = $1",
        [admin.id],
      );
      expect(auditAfter).toBeGreaterThanOrEqual(1);
      const noticesAfter = await count(
        "SELECT count(*) AS n FROM notifications WHERE kind = 'sales_license_rejected' AND user_id = $1",
        [admin.id],
      );
      expect(noticesAfter).toBeGreaterThan(noticesBefore);
    } finally {
      await db.end();
      await app.close();
    }
  }, 120_000);

  it("refusals persist: trust re-emit, gate record, tick wiring, breached and export before/after are pinned", () => {
    // 9967: savepoint door + re-emitted sales_update_rejected with commit:true
    expect(svc).toContain('callJSavepoint("sales_readiness_call"');
    expect(dbDoor).toContain("SAVEPOINT ${sp}");
    expect(svc).toContain("sales_update_trust_notify_reject(");
    expect(svc).toContain("rethrowTrustRefusal");
    expect(svc).toContain("commit: true");
    // 9968 guard: records gate_refused in the actor context before the 403
    const guard = src("license-module.guard.ts");
    expect(guard).toContain("protection_record_event('gate_refused'");
    expect(guard).toContain("applyContext");
    expect(guard).toContain("licenseModuleForPath");
    expect(guard).toContain("undecorated side path");
    const sql68 = mig("9968_signed_license_protection");
    expect(sql68).toContain("p_kind <> 'gate_refused'");
    expect(sql68).toContain("sales_readiness_tick()");
    expect(sql68).toContain("'sales_readiness'");
    expect(sql68).toContain("GRANT SELECT, UPDATE ON public.protection_events TO pmis_reset_owner");
    expect(sql68).not.toContain("GRANT SELECT, UPDATE, DELETE ON public.protection_events TO pmis_reset_owner");
    // central tick wiring, no parallel engine
    const jobs = readFileSync(join(root, "apps", "api", "src", "jobs", "jobs.service.ts"), "utf8");
    expect(jobs).toContain("sales_readiness_tick()");
    expect(jobs).toContain("jobEnabled('sales_readiness')");
    // open overdue support cases read as breached (computed in the definer door;
    // the service never reads the table directly)
    expect(mig("9965_support_sla")).toContain("resolution_due_at < now()");
    expect(svc).not.toContain("FROM support_cases");
    // audit export rows carry before/after for external checksum verification
    expect(mig("9964_audit_export")).toContain("'before', a.before, 'after', a.after");
    expect(schema).toContain("before: z.unknown().nullable()");
    expect(openapi).toContain("before: {}");
    // mock for the module-allowed read
    const handlers = readFileSync(
      join(root, "apps", "web", "src", "mocks", "handlers.settings.ts"), "utf8");
    expect(handlers).toContain("/sales-readiness/entitlements/module/:module");
  });

  it("license and support-case writers return the explicit contract projection, never the whole row", () => {
    // 9966/9968 add columns to installation_licenses and 9966 to support_cases; a whole-row
    // return would leak them into the strict response schemas and fail parsing after the
    // write (422 and rollback). The writers project exactly the contract fields.
    const lic = mig("9961_license_activation");
    expect(lic).not.toContain("row_to_json(r)");
    for (const f of ["'key_fingerprint', r.key_fingerprint", "'issued_to', r.issued_to",
      "'revoke_reason', r.revoke_reason"]) {
      expect(lic).toContain(f);
    }
    const cases = mig("9965_support_sla");
    expect(cases).not.toContain("row_to_json(r)");
    expect(cases).not.toContain("row_to_json(cur)");
    for (const f of ["'response_due_at', r.response_due_at", "'breached', r.breached",
      "'response_due_at', cur.response_due_at", "'breached', cur.breached"]) {
      expect(cases).toContain(f);
    }
    // The projected shapes are exactly what the strict schemas accept.
    expect(licenseResponseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000001", key_fingerprint: "a".repeat(64),
      issued_to: "Acme", issued_at: "2026-12-11T00:00:00.000Z", expires_at: null,
      status: "active", activated_at: "2026-12-11T00:00:00.000Z", activated_by: null,
      revoked_at: null, revoke_reason: null,
    }).success).toBe(true);
    expect(licenseResponseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000001", key_fingerprint: "a".repeat(64),
      issued_to: "Acme", issued_at: "2026-12-11T00:00:00.000Z", expires_at: null,
      status: "active", activated_at: "2026-12-11T00:00:00.000Z", activated_by: null,
      revoked_at: null, revoke_reason: null, seat_limit: 10, signed_payload: {},
    }).success).toBe(false);
    expect(supportCaseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000002", title: "Help", severity: "high",
      status: "open", description: null, response_due_at: "2026-12-12T00:00:00.000Z",
      resolution_due_at: "2026-12-13T00:00:00.000Z", opened_at: "2026-12-11T00:00:00.000Z",
      opened_by: null, resolved_at: null, breached: false,
    }).success).toBe(true);
    expect(supportCaseSchema.safeParse({
      id: "00000000-0000-0000-0000-000000000002", title: "Help", severity: "high",
      status: "open", description: null, response_due_at: "2026-12-12T00:00:00.000Z",
      resolution_due_at: "2026-12-13T00:00:00.000Z", opened_at: "2026-12-11T00:00:00.000Z",
      opened_by: null, resolved_at: null, breached: false, vendor_ticket_ref: "V-1",
    }).success).toBe(false);
  });

  it("audit blockers stay fixed: catalogue ords, seal by id, seat/signed guards, closed tables", () => {
    const sql66 = mig("9966_license_entitlements_support");
    const sql67 = mig("9967_signed_update_trust");
    const sql68 = mig("9968_signed_license_protection");
    // Catalogue kinds patch in place at ord 176-183; no wrapper, no ord collision
    // with wbs_assignment (74) / pmo_allocation_decided (75) / pmo_rollout_plan (175).
    for (const sql of [sql66, sql67, sql68]) {
      expect(sql).not.toContain("notif_catalogue_base_");
      expect(sql).toContain("AS t(ord, code, category");
    }
    expect(sql66).toContain("(176, ''sales_license_expiry''");
    expect(sql66).toContain("(179, ''sales_offline_package_recorded''");
    expect(sql67).toContain("(180, ''sales_update_rejected''");
    expect(sql68).toContain("(183, ''sales_protection_gate_refused''");
    // Rollback installs the version rolled back TO; every migration moves the row.
    expect(mig("9960_installer_upgrade_rollback")).toContain("installed_version = btrim(p_to_version)");
    expect(sql67).toContain("installed_version = btrim(p_to_version)");
    expect(sql66).toContain("installed_version = '0.15.9966'");
    expect(sql67).toContain("installed_version = '0.15.9967'");
    expect(sql68).toContain("installed_version = '0.15.9968'");
    // One active license guaranteed; seal/export select and hash the same id range.
    expect(mig("9961_license_activation")).toContain("installation_licenses_one_active_idx");
    expect(mig("9964_audit_export")).toContain("max(last_id) + 1");
    expect(mig("9964_audit_export")).toContain("h = e.sha256 AND n = e.row_count");
    expect(sql68).toContain("max(last_id) + 1");
    // Seat gate judges reactivation under a lock; signed guard demands payload equality.
    expect(sql68).toContain("BEFORE INSERT OR UPDATE OF status, deleted_at ON public.users");
    expect(sql68).toContain("sales_protection_seats");
    expect(sql68).toContain("NEW.seat_limit IS NOT DISTINCT FROM");
    // Tick is a job/admin door; tables are closed to direct app reads.
    expect(sql68).toContain("sales_readiness_tick: job context or admin.settings edit required");
    const grants = readFileSync(join(root, "db", "sql", "app_grants.sql"), "utf8");
    expect(grants).toContain("REVOKE ALL ON installation, installer_runs, installation_licenses");
    for (const m of ["9960_installer_upgrade_rollback", "9961_license_activation",
      "9964_audit_export", "9965_support_sla", "9966_license_entitlements_support",
      "9968_signed_license_protection"]) {
      expect(mig(m)).not.toContain("FOR SELECT USING (true)");
    }
    // Module gate refuses new use only: reads pass before any gate check.
    const guard = src("license-module.guard.ts");
    expect(guard).toContain("GET");
    expect(guard).toContain("HEAD");
    expect(guard).toContain("OPTIONS");
  });

  it("the three sales settings saves require a fresh step-up, as the registry declares", () => {
    const sql = mig("9968_signed_license_protection");
    expect(sql.match(/"step_up":true/g)).toHaveLength(3);
    for (const fn of ["saveEntitlementsSettings", "saveUpdateTrustSettings", "saveProtectionSettings"]) {
      expect(ctl).toContain(`this.svc.${fn}(auth, body)`);
      const body = svc.slice(svc.indexOf(`async ${fn}(`));
      expect(body.slice(0, body.indexOf("return this.call"))).toContain("await this.stepUp.require(auth);");
    }
    // Revoke, restore, signed-license import, the entitlements save and the
    // licence-evaluation start (999601) keep theirs: eight step-up doors.
    expect(svc.match(/await this\.stepUp\.require\(auth\);/g)).toHaveLength(8);
    for (const fn of ["importSignedLicense", "saveEntitlements", "startLicenseEvaluation"]) {
    // license verify door keep theirs: eight step-up doors in the service.
    for (const fn of ["importSignedLicense", "saveEntitlements"]) {
      const body = svc.slice(svc.indexOf(`async ${fn}(`));
      expect(body.slice(0, body.indexOf("return this.call"))).toContain("await this.stepUp.require(auth);");
    }
    expect(openapi).toContain("Save entitlement settings (audited, step-up)");
    expect(openapi).toContain("Save signed-update trust settings (audited, step-up)");
    expect(openapi).toContain("Save signed-license protection settings (audited, step-up)");
  });
});
