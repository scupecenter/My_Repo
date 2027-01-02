import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException } from "../common/problem";
import {
  integrityManifestStatus,
  loadLicensePublicKey,
  loadVendorPublicKey,
  licenseFingerprintDecision,
  publicKeyFingerprint,
  SignedLicenseError,
  verifySignedLicense,
} from "../common/signed-license";
import { parse } from "../common/zod";
import { inGrace, seatState } from "./license-entitlements.rules";
import { DbDoorService } from "../platform/db-door";
import { ActivationService } from "../settings/activation.service";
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
  verifyLicenseSchema,
  licenseExpiryJobSchema,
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
 * audited; every write also checks admin.settings edit in this service, before the database writer)
 * and the destructive ones — license revoke, restore request, signed-license import, entitlement
 * record saves and the three sales settings saves — additionally require a fresh step-up. The license key itself never reaches the database: it is hashed here
 * (SHA-256) and
 * only the fingerprint is sent. No subscription, billing or usage metering exists anywhere in this
 * bundle; the license does not cap projects, sites or users.
 */
@Injectable()
export class SalesReadinessService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly activation: ActivationService,
  ) {}

  private call(sql: Prisma.Sql): Promise<unknown> {
    // Savepoint door through the shared DbDoorService: a database refusal
    // rolls back to the savepoint only, so the request transaction stays
    // usable for recording the refusal (protection log / rejection
    // notification) and a commit:true problem can then persist that record.
    return this.door.callJSavepoint("sales_readiness_call", sql);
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


  /** The vendor public key entered and enabled in Settings (license.vendor_key,
   * activation) is the only key signed-license verification uses. It is stored
   * sealed (public_key_enc), so it is read through ActivationService, which
   * unseals it; reading a plain field here would never see the saved key.
   * Disabling or wiping it in Settings stops verification (fail closed;
   * existing use keeps working), with no environment or server-file fallback. */
  private async vendorKeyPem(): Promise<string | null> {
    try {
      return await this.activation.vendorKeyPem();
    } catch { /* no readable Settings key: fail closed below */ }
    return null;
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
    // No direct table reads in this service: the app role holds no SELECT on
    // the sales tables (RLS is not USING(true) there), so every read goes
    // through a SECURITY DEFINER door like the writers do.
    const auditCounts = (await this.call(Prisma.sql`SELECT audit_counts_json() AS j`)) as {
      exports: number; seals: number; last_seal_at: string | null;
    };
    const caseCounts = (await this.call(Prisma.sql`SELECT support_case_counts_json() AS j`)) as {
      open_cases: number; breached_cases: number;
    };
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
        exports: Number(auditCounts?.exports ?? 0),
        seals: Number(auditCounts?.seals ?? 0),
        last_seal_at: auditCounts?.last_seal_at ?? null,
      },
      support: {
        default_plan: sla.default_plan,
        open_cases: Number(caseCounts?.open_cases ?? 0),
        breached_cases: Number(caseCounts?.breached_cases ?? 0),
      },
      sales_settings: { version: sales.version, items: sales.items },
    });
  }

  /** GET /sales-readiness/installation/runs */
  async installationRuns() {
    await this.access.requireAdmin("admin.settings", "view");
    const rows = await this.call(Prisma.sql`SELECT installer_runs_json() AS j`);
    return parse(recordRunResponseSchema.array(), rows ?? []);
  }

  /** POST /sales-readiness/installation/runs */
  async recordRun(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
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

  /** The protection switches the license doors judge (9968 settings object). */
  private async protectionSwitches(): Promise<{ enabled: boolean; requireSigned: boolean }> {
    const j = (await this.call(Prisma.sql`SELECT sales_protection_settings_state() AS j`)) as {
      settings?: { enabled?: unknown; require_signed_license?: unknown };
    };
    return {
      enabled: j.settings?.enabled !== false,
      requireSigned: j.settings?.require_signed_license !== false,
    };
  }

  /** POST /sales-readiness/license/activate. A text key is proof of purchase only: while a
   * signed license is required (the seeded default) it does not activate anything and opens
   * no seat/module gate — the vendor-signed document is the activation. Turning
   * require_signed_license off in the protection settings is the audited admin decision
   * that lets the text key activate again (migration 99810 enforces the same in the database). */
  async activateLicense(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(activateLicenseSchema, raw ?? {});
    const switches = await this.protectionSwitches();
    if (switches.enabled && switches.requireSigned) {
      throw new ProblemException(422, "validation_failed", {
        detail:
          "A text key alone does not activate this installation while a signed license is required. " +
          "Install the vendor public key in Settings, verify the signed license document, then import it; " +
          "or turn off the signed-license requirement in the protection settings (audited, with a reason).",
        errors: [{ path: "/key", code: "signed_license_required", message: "Signed license required." }],
      });
    }
    const fingerprint = createHash("sha256").update(b.key, "utf8").digest("hex");
    const j = await this.call(
      Prisma.sql`SELECT license_activate(${fingerprint}::text, ${b.issued_to}::text,
        ${b.expires_at ?? null}::timestamptz, ${b.reason}::text) AS j`,
    );
    return parse(licenseResponseSchema, j);
  }

  /** POST /sales-readiness/license/revoke (step-up) */
  async revokeLicense(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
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
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(setupStepSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT setup_record_step(${b.step}::text, ${b.status}::text, ${b.choice ?? null}::text,
        ${b.detail ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(setupStepResponseSchema, j);
  }

  /** POST /sales-readiness/setup/complete */
  async completeSetup(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(setupCompleteSchema, raw ?? {});
    return this.call(Prisma.sql`SELECT setup_complete(${b.reason}::text) AS j`);
  }

  /** GET /sales-readiness/backups */
  async backups() {
    await this.access.requireAdmin("admin.settings", "view");
    const status = (await this.call(Prisma.sql`SELECT backups_status() AS j`)) as Record<string, unknown>;
    const runs = await this.call(Prisma.sql`SELECT installation_backups_json() AS j`);
    const restores = await this.call(Prisma.sql`SELECT installation_restores_json() AS j`);
    return {
      status,
      runs: parse(backupRowSchema.array(), runs ?? []),
      restores: parse(restoreRowSchema.array(), restores ?? []),
    };
  }

  /** POST /sales-readiness/backups/record */
  async recordBackup(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(recordBackupSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT backup_record_run(${b.kind}::text, ${b.location}::text, ${b.size_bytes ?? null}::bigint,
        ${b.checksum ?? null}::text, ${b.status}::text, ${b.reason}::text) AS j`,
    );
    return parse(backupRowSchema, j);
  }

  /** POST /sales-readiness/backups/:id/drill */
  async recordDrill(id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(recordDrillSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT backup_record_drill(${id}::uuid, ${b.result}::text, ${b.note ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(restoreRowSchema, j);
  }

  /** POST /sales-readiness/backups/:id/restore-request (step-up) */
  async requestRestore(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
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
    const rows = await this.call(Prisma.sql`SELECT audit_exports_json() AS j`);
    return parse(auditExportsResponseSchema, rows ?? { exports: [], seals: [] });
  }

  /** POST /sales-readiness/audit/export */
  async exportAudit(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(auditExportSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT audit_log_export(${b.since}::timestamptz, ${b.until}::timestamptz, ${b.format}::text, ${b.reason}::text) AS j`,
    );
    return parse(auditExportResponseSchema, j);
  }

  /** POST /sales-readiness/audit/exports/:id/verify */
  async verifyExport(id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(auditExportVerifySchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT audit_log_export_verify(${id}::uuid, ${b.reason}::text) AS j`,
    );
    return parse(auditExportVerifyResponseSchema, j);
  }

  /** POST /sales-readiness/audit/seal */
  async sealAudit(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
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
    await this.access.requireAdmin("admin.settings", "edit");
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
    const rows = await this.call(Prisma.sql`SELECT support_cases_json() AS j`);
    return parse(supportCaseSchema.array(), rows ?? []);
  }

  /** POST /sales-readiness/support/cases */
  async openCase(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(openCaseSchema, raw ?? {});
    const j = await this.call(
      Prisma.sql`SELECT support_case_open(${b.title}::text, ${b.severity}::text,
        ${b.description ?? null}::text, ${b.reason}::text) AS j`,
    );
    return parse(supportCaseSchema, j);
  }

  /** PATCH /sales-readiness/support/cases/:id */
  async setCaseStatus(id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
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
  /** POST /sales-readiness/entitlements/:kind (step-up): entitlement records
   * (support contracts, diagnostics/offline packages) change what the license
   * grants, so saving one needs the same fresh step-up as the settings saves. */
  async saveEntitlements(auth: AuthContext, kind: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    await this.stepUp.require(auth);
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
    // The database door already judges through license_gate_check (9968):
    // module listing, protection/enforcement switches and expiry past grace.
    // Answer with that judgement verbatim — recomputing from licensed +
    // enforce_modules alone would report allowed=true for a license expired
    // past grace. A missing/non-boolean judgement fails closed. This is the
    // new-use judgement; reads are never refused by the module gate.
    return { ...j, allowed: j.allowed === true };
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
  /** POST /sales-readiness/license/evaluation (step-up): accept the evaluation window (999601). */
  async startLicenseEvaluation(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(importSignedLicenseSchema.pick({ reason: true }), raw ?? {});
    await this.stepUp.require(auth);
    return this.call(Prisma.sql`SELECT admin_start_license_evaluation(${b.reason}::text) AS j`);
  }
  /** GET /sales-readiness/protection: version, update-key fingerprint, license status, integrity
   * status (manifest file when present, else the settings field) and the rejection/tamper log. */
  async protection() {
    await this.access.requireAdmin("admin.settings", "view");
    const j = (await this.call(Prisma.sql`SELECT protection_status_json() AS j`)) as Record<string, unknown>;
    const pem = await this.vendorKeyPem();
    let vendorKeyFingerprint: string | null;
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
  /** POST /sales-readiness/license/verify: check a text key and/or a signed document
   * before activating or importing. Writes nothing and stores no secret: the key is
   * hashed here and only its fingerprint prefix comes back. */
  async verifyLicense(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(verifyLicenseSchema, raw ?? {});
    const switches = await this.protectionSwitches();
    const result: Record<string, unknown> = {
      require_signed_license: switches.enabled && switches.requireSigned,
      key: null,
      document: null,
    };
    if (b.key !== undefined) {
      const fingerprint = createHash("sha256").update(b.key, "utf8").digest("hex");
      result.key = {
        ok: true,
        fingerprint_prefix: fingerprint.slice(0, 8),
        would_activate: !(switches.enabled && switches.requireSigned),
        detail: switches.enabled && switches.requireSigned
          ? "The key format is valid, but a text key alone does not activate while a signed license is required."
          : "The key format is valid and the signed-license requirement is off, so this key can activate.",
      };
    }
    {
      // Verification always runs; an absent document cannot verify and its
      // refusal is discarded, so presence never decides whether the check runs.
      const trust = (await this.call(Prisma.sql`SELECT sales_update_trust_settings_state() AS j`)) as {
        settings?: { trusted_key_fingerprint?: string };
      };
      let document: Record<string, unknown>;
      try {
        const verified = verifySignedLicense(
          b.document,
          await this.vendorKeyPem(),
          trust.settings?.trusted_key_fingerprint ?? "",
        );
        document = {
          ok: true,
          license_id: verified.payload.license_id,
          issued_to: verified.payload.issued_to,
          edition: verified.payload.edition,
          seat_limit: verified.payload.seat_limit,
          modules: verified.payload.modules,
          expires_at: verified.payload.expires_at,
          grace_days: verified.payload.grace_days,
          signing_key_fingerprint: verified.signingKeyFingerprint,
          detail: "The signed license verifies against the installed vendor public key. Nothing was imported.",
        };
      } catch (e) {
        document = {
          ok: false,
          detail: e instanceof SignedLicenseError ? e.message : "The signed license could not be verified.",
        };
      }
      if (b.document !== undefined) result.document = document;
    }
    return result;
  }

  /** GET /sales-readiness/license/expiry-job: the sales_readiness registry switch that
   * runs the license-expiry notices, shown inside the license section itself. */
  async licenseExpiryJob() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.call(Prisma.sql`SELECT license_expiry_job_json() AS j`);
  }

  /** PUT /sales-readiness/license/expiry-job (step-up): switch the expiry notices on or
   * off from the license section, with a reason, audited in the database door (9981). */
  async setLicenseExpiryJob(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(licenseExpiryJobSchema, raw ?? {});
    await this.stepUp.require(auth);
    return this.call(
      Prisma.sql`SELECT license_expiry_job_set(${b.enabled}::boolean, ${b.reason}::text) AS j`,
    );
  }

  /** POST /sales-readiness/license/import-signed (step-up): verify Ed25519 offline, then import.
   * Importing replaces the signed license the gates judge, so it needs a fresh step-up like revoke.
   * Forged or unsigned documents are refused, recorded in the protection log, audited and notified. */
  async importSignedLicense(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(importSignedLicenseSchema, raw ?? {});
    await this.stepUp.require(auth);
    const trust = (await this.call(Prisma.sql`SELECT sales_update_trust_settings_state() AS j`)) as {
      settings?: { trusted_key_fingerprint?: string };
    };
    let verified;
    try {
      verified = verifySignedLicense(
        b.document,
        loadLicensePublicKey(),
        await this.vendorKeyPem(),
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
    // Item 19 settings (9981 section 5): a bound license for a different
    // installation, or an unbound one while binding is required, is refused
    // at import (recorded + notified like a forged one) while enforcement is
    // on. With enforcement off the import proceeds and the gate only warns.
    // No fingerprint is ever echoed beyond the one the protection screen
    // already shows the admin; the license secret never reaches the log.
    const protection = (await this.call(
      Prisma.sql`SELECT protection_status_json() AS j`,
    )) as {
      installation_fingerprint?: string | null;
      settings?: {
        enforce_installation_binding?: boolean;
        require_installation_binding?: boolean;
      };
    };
    const decision = licenseFingerprintDecision({
      bound: verified.payload.installation_fingerprint,
      actual: protection.installation_fingerprint ?? null,
      enforceBinding: protection.settings?.enforce_installation_binding !== false,
      requireBinding: protection.settings?.require_installation_binding === true,
    });
    if (decision === "refuse-new-use" || decision === "refuse-unbound") {
      const message =
        decision === "refuse-unbound"
          ? "This signed license is not bound to an installation, and the protection settings require an installation-bound license. Ask the vendor to re-issue it with this installation fingerprint (shown on the protection screen)."
          : "This signed license was issued for a different installation, so it was refused and recorded. Import a signed license bound to this installation (its fingerprint is on the protection screen); existing data stays readable.";
      try {
        await this.call(
          Prisma.sql`SELECT protection_record_event('license_rejected'::text, ${message}::text, ${null}::text) AS j`,
        );
      } catch {
        /* the refusal stands even if recording fails */
      }
      throw new ProblemException(422, "validation_failed", {
        detail: message,
        errors: [{ path: "/document", code: decision, message }],
        commit: true,
      });
    }
    return this.call(
      Prisma.sql`SELECT license_import_signed(${JSON.stringify(verified.payload)}::jsonb,
        ${verified.signatureFingerprint}::text, ${verified.signingKeyFingerprint}::text, ${b.reason}::text) AS j`,
    );
  }
}

