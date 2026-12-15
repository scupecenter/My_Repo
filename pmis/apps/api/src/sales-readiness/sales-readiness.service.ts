import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { mapDbError } from "../common/db-errors";
import { ProblemException } from "../common/problem";
import {
  integrityManifestStatus,
  loadVendorPublicKey,
  publicKeyFingerprint,
  SignedLicenseError,
  verifySignedLicense,
} from "./signed-license";
import { parse } from "../common/zod";
import { inGrace, moduleAllowed, seatState } from "./license-entitlements.rules";
import { DbService } from "../db/db.service";
import {
  activateLicenseSchema,
  auditExportResponseSchema,
  auditExportSchema,
  auditExportVerifyResponseSchema,
  auditExportVerifySchema,
  auditExportsResponseSchema,
  auditSealSchema,
  backupRowSchema,
  licenseResponseSchema,
  openCaseSchema,
  recordBackupSchema,
  recordDrillSchema,
  recordRunResponseSchema,
  recordRunSchema,
  requestRestoreSchema,
  restoreRowSchema,
  revokeLicenseSchema,
  salesReadinessStatusSchema,
  importSignedLicenseSchema,
  saveSalesProtectionSettingsSchema,
  salesProtectionSettingsStateSchema,
  saveSalesUpdateTrustSettingsSchema,
  saveSlaSchema,
  salesUpdateTrustSettingsStateSchema,
  setCaseStatusSchema,
  setupCompleteSchema,
  setupStepResponseSchema,
  setupStepSchema,
  slaPolicySchema,
  slaResponseSchema,
  supportCaseSchema,
} from "./sales-readiness.schema";

/**
 * PMO bundle J-5 (migrations 9960-9965): the sales-readiness API. One thin service over the guarded
 * database writers: installer runs, license activation, the setup wizard, backup/restore records,
 * sealed audit exports and seals, SLA policies and support cases. Reads need admin.settings view;
 * writes are gated inside the database functions (admin.settings edit for all regions, reason,
 * audited) and the two destructive ones — license revoke and restore request — additionally require a
 * fresh step-up. The license key itself never reaches the database: it is hashed here (SHA-256) and
 * only the fingerprint is sent. No subscription, billing or usage metering exists anywhere in this
 * bundle; the license does not cap projects, sites or users.
 */
@Injectable()
export class SalesReadinessService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async call(sql: Prisma.Sql): Promise<unknown> {
    // Savepoint door (same pattern as DbCallService): a database refusal rolls
    // back to the savepoint only, so the request transaction stays usable for
    // recording the refusal (protection log / rejection notification) and a
    // commit:true problem can then persist that record.
    await this.db.tx.$executeRaw`SAVEPOINT sales_readiness_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT sales_readiness_call`;
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sales_readiness_call`;
      throw p;
    }
  }

  /** 9967: a signed-update trust refusal (offline package / installer downgrade) is
   * re-emitted as sales_update_rejected in the still-open transaction, then the
   * original problem is thrown with commit:true so the notification persists
   * instead of rolling back with the refused write. Other refusals pass through. */
  private async rethrowTrustRefusal(e: unknown, ref: string): Promise<never> {
    if (e instanceof ProblemException) {
      const detail = [e.opts.detail, ...(e.opts.errors ?? []).map((x) => x.message ?? "")]
        .filter(Boolean).join(" ");
      const trustRefusal =
        /signed update needs|signing key fingerprint does not match|Downgrades are refused|not a numeric dotted version/i
          .test(detail);
      if (trustRefusal) {
        try {
          await this.call(
            Prisma.sql`SELECT sales_update_trust_notify_reject(${ref}::text, ${detail}::text) AS j`,
          );
        } catch {
          /* the refusal stands even if notifying fails */
        }
        throw new ProblemException(e.getStatus(), e.code, { ...e.opts, commit: true });
      }
    }
    throw e;
  }

  /** GET /sales-readiness/status */
  async status() {
    await this.access.requireAdmin("admin.settings", "view");
    const installation = (await this.call(Prisma.sql`SELECT installer_status() AS j`)) as {
      installed_version: string;
      installed_at: string;
      runs: number;
      last_run: unknown;
      upgrade_script: string;
      rollback_script: string;
      pre_update_backup_script: string;
    };
    const license = (await this.call(Prisma.sql`SELECT license_status() AS j`)) as Record<string, unknown>;
    const setup = (await this.call(Prisma.sql`SELECT setup_status() AS j`)) as Record<string, unknown>;
    const backups = (await this.call(Prisma.sql`SELECT backups_status() AS j`)) as Record<string, unknown>;
    const auditCounts = await this.db.tx.$queryRaw<{ exports: bigint; seals: bigint; last_seal_at: Date | null }[]>`
      SELECT (SELECT count(*) FROM installation_audit_exports) AS exports,
        (SELECT count(*) FROM installation_audit_seals) AS seals,
        (SELECT max(sealed_at) FROM installation_audit_seals) AS last_seal_at`;
    const caseCounts = await this.db.tx.$queryRaw<{ open_cases: bigint; breached_cases: bigint }[]>`
      SELECT count(*) FILTER (WHERE status IN ('open', 'in_progress', 'waiting')) AS open_cases,
        count(*) FILTER (WHERE breached OR (status IN ('open', 'in_progress', 'waiting') AND resolution_due_at < now())) AS breached_cases FROM support_cases`;
    const sales = (await this.call(Prisma.sql`SELECT system_values_json('sales') AS j`)) as {
      version: number;
      items: { key: string; value: unknown }[];
    };
    const sla = (await this.call(Prisma.sql`SELECT support_sla_json() AS j`)) as {
      default_plan: "standard" | "premium";
    };
    return parse(salesReadinessStatusSchema, {
      installation,
      license,
      setup,
      backups,
      audit: {
        exports: Number(auditCounts[0]?.exports ?? 0),
        seals: Number(auditCounts[0]?.seals ?? 0),
        last_seal_at: auditCounts[0]?.last_seal_at ? auditCounts[0].last_seal_at.toISOString() : null,
      },
      support: {
        default_plan: sla.default_plan,
        open_cases: Number(caseCounts[0]?.open_cases ?? 0),
        breached_cases: Number(caseCounts[0]?.breached_cases ?? 0),
      },
      sales_settings: { version: sales.version, items: sales.items },
    });
  }

  /** GET /sales-readiness/installation/runs */
  async installationRuns() {
    await this.access.requireAdmin("admin.settings", "view");
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.recorded_at DESC, r.id DESC), '[]'::jsonb) AS j
        FROM (SELECT * FROM installer_runs ORDER BY recorded_at DESC, id DESC LIMIT 100) r`,
    );
    return parse(recordRunResponseSchema.array(), rows[0]?.j ?? []);
  }

  /** POST /sales-readiness/installation/runs */
  async recordRun(raw: unknown) {
    const b = parse(recordRunSchema, raw ?? {});
    try {
      const j = await this.call(
        Prisma.sql`SELECT installer_record_run(${b.kind}::text, ${b.from_version}::text, ${b.to_version}::text,
          ${b.status}::text, ${b.backup_ref ?? null}::text, ${b.reason}::text) AS j`,
      );
      return parse(recordRunResponseSchema, j);
    } catch (e) {
      return this.rethrowTrustRefusal(e, `installer ${b.kind} to ${b.to_version}`);
    }
  }

  /** GET /sales-readiness/license */
  async license() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.call(Prisma.sql`SELECT license_status() AS j`);
  }

  /** POST /sales-readiness/license/activate */
  async activateLicense(raw: unknown) {
    const b = parse(activateLicenseSchema, raw ?? {});
    const fingerprint = createHash("sha256").update(b.key, "utf8").digest("hex");
    const j = await this.call(
      Prisma.sql`SELECT license_activate(${fingerprint}::text, ${b.issued_to}::text,
        ${b.expires_at ?? null}::timestamptz, ${b.reason}::text) AS j`,
    );
    return parse(licenseResponseSchema, j);
  }

  /** POST /sales-readiness/license/revoke (step-up) */
  async revokeLicense(auth: AuthContext, raw: unknown) {
    const b = parse(revokeLicenseSchema, raw ?? {});
    await this.stepUp.require(auth);
    const j = await this.call(Prisma.sql`SELECT license_revoke(${b.reason}::text) AS j`);
    return parse(licenseResponseSchema, j);
  }

  /** GET /sales-readiness/setup */
  async setup() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.call(Prisma.sql`SELECT setup_status() AS j`);
  }

  /** POST /sales-readiness/setup/step */
  async recordStep(raw: unknown) {
    const b = parse(setupStepSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT setup_record_step(${b.step}::text, ${b.status}::text, ${b.choice ?? null}::text,
        ${b.detail ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(setupStepResponseSchema, j);
  }

  /** POST /sales-readiness/setup/complete */
  async completeSetup(raw: unknown) {
    const b = parse(setupCompleteSchema, raw ?? {});
    return this.call(Prisma.sql`SELECT setup_complete(${b.reason}::text) AS j`);
  }

  /** GET /sales-readiness/backups */
  async backups() {
    await this.access.requireAdmin("admin.settings", "view");
    const status = (await this.call(Prisma.sql`SELECT backups_status() AS j`)) as Record<string, unknown>;
    const runs = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.recorded_at DESC, r.id DESC), '[]'::jsonb) AS j
        FROM (SELECT * FROM installation_backups ORDER BY recorded_at DESC, id DESC LIMIT 100) r`,
    );
    const restores = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.requested_at DESC, r.id DESC), '[]'::jsonb) AS j
        FROM (SELECT * FROM installation_restores ORDER BY requested_at DESC, id DESC LIMIT 100) r`,
    );
    return {
      status,
      runs: parse(backupRowSchema.array(), runs[0]?.j ?? []),
      restores: parse(restoreRowSchema.array(), restores[0]?.j ?? []),
    };
  }

  /** POST /sales-readiness/backups/record */
  async recordBackup(raw: unknown) {
    const b = parse(recordBackupSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT backup_record_run(${b.kind}::text, ${b.location}::text, ${b.size_bytes ?? null}::bigint,
        ${b.checksum ?? null}::text, ${b.status}::text, ${b.reason}::text) AS j`,
    );
    return parse(backupRowSchema, j);
  }

  /** POST /sales-readiness/backups/:id/drill */
  async recordDrill(id: string, raw: unknown) {
    const b = parse(recordDrillSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT backup_record_drill(${id}::uuid, ${b.result}::text, ${b.note ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(restoreRowSchema, j);
  }

  /** POST /sales-readiness/backups/:id/restore-request (step-up) */
  async requestRestore(auth: AuthContext, id: string, raw: unknown) {
    const b = parse(requestRestoreSchema, raw ?? {});
    await this.stepUp.require(auth);
    const j = await this.call(
      Prisma.sql`SELECT backup_request_restore(${id}::uuid, ${b.reason}::text) AS j`,
    );
    return parse(restoreRowSchema, j);
  }

  /** GET /sales-readiness/audit/exports */
  async auditExports() {
    await this.access.requireAdmin("admin.settings", "view");
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT jsonb_build_object(
        'exports', (SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.exported_at DESC, r.id DESC), '[]'::jsonb)
          FROM (SELECT * FROM installation_audit_exports ORDER BY exported_at DESC, id DESC LIMIT 100) r),
        'seals', (SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.sealed_at DESC, r.id DESC), '[]'::jsonb)
          FROM (SELECT * FROM installation_audit_seals ORDER BY sealed_at DESC, id DESC LIMIT 100) r)) AS j`,
    );
    return parse(auditExportsResponseSchema, rows[0]?.j ?? { exports: [], seals: [] });
  }

  /** POST /sales-readiness/audit/export */
  async exportAudit(raw: unknown) {
    const b = parse(auditExportSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT audit_log_export(${b.since}::timestamptz, ${b.until}::timestamptz, ${b.format}::text, ${b.reason}::text) AS j`,
    );
    return parse(auditExportResponseSchema, j);
  }

  /** POST /sales-readiness/audit/exports/:id/verify */
  async verifyExport(id: string, raw: unknown) {
    const b = parse(auditExportVerifySchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT audit_log_export_verify(${id}::uuid, ${b.reason}::text) AS j`,
    );
    return parse(auditExportVerifyResponseSchema, j);
  }

  /** POST /sales-readiness/audit/seal */
  async sealAudit(raw: unknown) {
    const b = parse(auditSealSchema, raw ?? {});
    return this.call(Prisma.sql`SELECT audit_log_seal(${b.reason}::text) AS j`);
  }

  /** GET /sales-readiness/support/sla */
  async sla() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = await this.call(Prisma.sql`SELECT support_sla_json() AS j`);
    return parse(slaResponseSchema, j);
  }

  /** PUT /sales-readiness/support/sla/:plan */
  async saveSla(planRaw: string, raw: unknown) {
    const plan = parse(z.enum(["standard", "premium"]), planRaw);
    const b = parse(saveSlaSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT support_sla_save(${plan}::text, ${JSON.stringify(b.response_hours)}::jsonb,
        ${JSON.stringify(b.resolution_hours)}::jsonb, ${b.business_hours}::text,
        ${JSON.stringify(b.channels)}::jsonb, ${b.is_default ?? false}::boolean, ${b.reason}::text) AS j`,
    );
    return parse(slaPolicySchema, j);
  }

  /** GET /sales-readiness/support/cases */
  async cases() {
    await this.access.requireAdmin("admin.settings", "view");
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT coalesce(jsonb_agg(row_to_json(r) ORDER BY r.opened_at DESC, r.id DESC), '[]'::jsonb) AS j
        FROM (SELECT id, title, severity, status, description, response_due_at, resolution_due_at, opened_at, opened_by, resolved_at, (breached OR (status IN ('open', 'in_progress', 'waiting') AND resolution_due_at < now())) AS breached FROM support_cases ORDER BY opened_at DESC, id DESC LIMIT 100) r`,
    );
    return parse(supportCaseSchema.array(), rows[0]?.j ?? []);
  }

  /** POST /sales-readiness/support/cases */
  async openCase(raw: unknown) {
    const b = parse(openCaseSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT support_case_open(${b.title}::text, ${b.severity}::text,
        ${b.description ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(supportCaseSchema, j);
  }

  /** PATCH /sales-readiness/support/cases/:id */
  async setCaseStatus(id: string, raw: unknown) {
    const b = parse(setCaseStatusSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT support_case_set_status(${id}::uuid, ${b.status}::text, ${b.note ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(supportCaseSchema, j);
  }

  // --- License entitlements, vendor support, offline packages (9966) ---
  async entitlementsSettings() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.call(Prisma.sql`SELECT sales_entitlements_settings_state() AS j`);
  }
  async saveEntitlementsSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000), version: z.number().int().optional() }).strict(), raw ?? {});
    await this.stepUp.require(auth);
    return this.call(Prisma.sql`SELECT admin_set_sales_entitlements_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async entitlements() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = (await this.call(Prisma.sql`SELECT license_entitlements_json() AS j`)) as Record<string, unknown>;
    // The pure rules mirror the SQL judgement (9966): the seat and grace
    // figures are recomputed here from the same inputs the database used.
    const seats = seatState(
      typeof j.seat_limit === "number" ? j.seat_limit : null,
      typeof j.seats_used === "number" ? j.seats_used : 0,
      j.enforce_seats === true,
    );
    return {
      ...j,
      seats_remaining: seats.seats_remaining,
      seat_limit_exceeded: seats.exceeded,
      in_grace: inGrace(
        typeof j.expires_at === "string" ? j.expires_at : null,
        typeof j.grace_days === "number" ? j.grace_days : 30,
      ),
    };
  }
  async saveEntitlements(kind: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    try {
      return await this.call(Prisma.sql`SELECT sales_entitlements_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
    } catch (e) {
      const ref = typeof b.record.package_ref === "string" ? b.record.package_ref : kind;
      return this.rethrowTrustRefusal(e, ref);
    }
  }
  async moduleAllowed(module: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const j = (await this.call(Prisma.sql`SELECT license_module_allowed(${module}::text) AS j`)) as Record<string, unknown>;
    // Same judgement as the pure rule: an unlisted module is refused only
    // while module enforcement is on.
    const allowed = moduleAllowed(j.licensed === true ? [module] : ["__unlisted__"], module, j.enforce_modules === true);
    return { ...j, allowed };
  }

  // --- Signed-update trust (9967) ---
  async updateTrustSettings() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = await this.call(Prisma.sql`SELECT sales_update_trust_settings_state() AS j`);
    return parse(salesUpdateTrustSettingsStateSchema, j);
  }
  async saveUpdateTrustSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(saveSalesUpdateTrustSettingsSchema, raw ?? {});
    await this.stepUp.require(auth);
    const j = await this.call(Prisma.sql`SELECT admin_set_sales_update_trust_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
    return parse(salesUpdateTrustSettingsStateSchema, j);
  }

  // --- Signed-license protection + protection screen (9968) ---
  async protectionSettings() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = await this.call(Prisma.sql`SELECT sales_protection_settings_state() AS j`);
    return parse(salesProtectionSettingsStateSchema, j);
  }
  async saveProtectionSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(saveSalesProtectionSettingsSchema, raw ?? {});
    await this.stepUp.require(auth);
    const j = await this.call(Prisma.sql`SELECT admin_set_sales_protection_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
    return parse(salesProtectionSettingsStateSchema, j);
  }
  /** GET /sales-readiness/protection: version, update-key fingerprint, license status, integrity
   * status (manifest file when present, else the settings field) and the rejection/tamper log. */
  async protection() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = (await this.call(Prisma.sql`SELECT protection_status_json() AS j`)) as Record<string, unknown>;
    const pem = loadVendorPublicKey();
    let vendorKeyFingerprint: string | null = null;
    try {
      vendorKeyFingerprint = pem ? publicKeyFingerprint(pem) : null;
    } catch {
      vendorKeyFingerprint = null;
    }
    const manifest = integrityManifestStatus();
    return {
      ...j,
      vendor_key_installed: Boolean(pem),
      vendor_key_fingerprint: vendorKeyFingerprint,
      integrity: manifest ?? j.integrity,
    };
  }
  /** POST /sales-readiness/license/import-signed: verify Ed25519 offline, then import. Forged or
   * unsigned documents are refused, recorded in the protection log, audited and notified. */
  async importSignedLicense(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(importSignedLicenseSchema, raw ?? {});
    const trust = (await this.call(Prisma.sql`SELECT sales_update_trust_settings_state() AS j`)) as {
      settings?: { trusted_key_fingerprint?: string };
    };
    let verified;
    try {
      verified = verifySignedLicense(
        b.document,
        loadVendorPublicKey(),
        trust.settings?.trusted_key_fingerprint ?? "",
      );
    } catch (e) {
      if (e instanceof SignedLicenseError) {
        try {
          await this.call(
            Prisma.sql`SELECT protection_record_event('license_rejected'::text, ${e.message}::text, ${null}::text) AS j`,
          );
        } catch {
          /* the refusal stands even if recording fails */
        }
        // commit:true: the protection_record_event row, its audit row and the
        // central notification above must survive the 422, not roll back with it.
        throw new ProblemException(422, "validation_failed", {
          detail: e.message,
          errors: [{ path: "/document", code: e.code, message: e.message }],
          commit: true,
        });
      }
      throw e;
    }
    return this.call(
      Prisma.sql`SELECT license_import_signed(${JSON.stringify(verified.payload)}::jsonb,
        ${verified.signatureFingerprint}::text, ${verified.signingKeyFingerprint}::text, ${b.reason}::text) AS j`,
    );
  }
}
