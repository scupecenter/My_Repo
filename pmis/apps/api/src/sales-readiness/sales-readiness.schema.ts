import { z } from "zod";

/**
 * PMO bundle J-5 (migrations 9960-9965): the sales-readiness API (installer, license, setup wizard,
 * backup/restore, audit export, support/SLA). Every write carries a reason (3 to 500 characters) and
 * goes through a guarded database writer (admin.settings edit for all regions, audited); the license
 * key itself never reaches the database — the API hashes it (SHA-256) and sends only the fingerprint.
 * The license key format is WORKSPACE-XXXX-XXXX-XXXX-XXXX (A-Z, 0-9); the key is proof of purchase, not a
 * kill-switch: an installation without an activated license keeps working.
 */

const reasonSchema = z.string().trim().min(3).max(500);
const licenseKeySchema = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^WORKSPACE-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/));

const runSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["upgrade", "rollback"]),
    from_version: z.string(),
    to_version: z.string(),
    status: z.enum(["ok", "failed", "rolled_back"]),
    backup_ref: z.string().nullable(),
    reason: z.string(),
    recorded_at: z.string(),
    recorded_by: z.string().nullable(),
  })
  .strict();

export const salesReadinessStatusSchema = z
  .object({
    installation: z.object({
      installed_version: z.string(),
      installed_at: z.string(),
      runs: z.number().int(),
      last_run: z
        .object({
          kind: z.string(),
          from_version: z.string(),
          to_version: z.string(),
          status: z.string(),
          backup_ref: z.string().nullable(),
          recorded_at: z.string(),
        })
        .nullable(),
      upgrade_script: z.string(),
      rollback_script: z.string(),
      pre_update_backup_script: z.string(),
    }),
    license: z.object({
      activated: z.boolean(),
      status: z.enum(["not_activated", "active", "expired", "revoked", "superseded"]),
      issued_to: z.string().nullable(),
      expires_at: z.string().nullable(),
      activated_at: z.string().nullable(),
      fingerprint_prefix: z.string().nullable(),
      expiry_reminder_days: z.number().int(),
    }),
    setup: z.object({
      steps: z.array(
        z.object({
          step: z.string(),
          status: z.enum(["pending", "done", "skipped"]),
          choice: z.string().nullable(),
          detail: z.string().nullable(),
          updated_at: z.string(),
        }),
      ),
      completed_at: z.string().nullable(),
      required_done: z.boolean(),
      required_steps: z.array(z.string()),
      consumed_settings: z.record(z.string(), z.unknown().nullable()).optional(),
      project_limit: z.null(),
    }),
    backups: z.object({
      last_success: z
        .object({ at: z.string(), mode: z.string(), type: z.string() })
        .nullable(),
      runs: z.number().int(),
      restores: z.number().int(),
      drills: z.number().int(),
      retention_days: z.number().int(),
      require_before_restore: z.boolean(),
    }),
    audit: z.object({
      exports: z.number().int(),
      seals: z.number().int(),
      last_seal_at: z.string().nullable(),
    }),
    support: z.object({
      default_plan: z.enum(["standard", "premium"]),
      open_cases: z.number().int(),
      breached_cases: z.number().int(),
    }),
    sales_settings: z.object({
      version: z.number().int(),
      items: z.array(z.object({ key: z.string(), value: z.unknown() }).passthrough()),
    }),
  })
  .strict();


export const recordRunSchema = z
  .object({
    kind: z.enum(["upgrade", "rollback"]),
    from_version: z.string().trim().min(1).max(50),
    to_version: z.string().trim().min(1).max(50),
    status: z.enum(["ok", "failed", "rolled_back"]),
    backup_ref: z.string().trim().max(500).optional(),
    reason: reasonSchema,
  })
  .strict();
export const recordRunResponseSchema = runSchema;

export const licenseResponseSchema = z
  .object({
    id: z.string(),
    key_fingerprint: z.string().length(64),
    issued_to: z.string(),
    issued_at: z.string(),
    expires_at: z.string().nullable(),
    status: z.enum(["active", "revoked", "superseded"]),
    activated_at: z.string(),
    activated_by: z.string().nullable(),
    revoked_at: z.string().nullable(),
    revoke_reason: z.string().nullable(),
  })
  .strict();

export const activateLicenseSchema = z
  .object({
    key: licenseKeySchema,
    issued_to: z.string().trim().min(1).max(200),
    expires_at: z.string().datetime({ offset: true }).nullable().optional(),
    reason: reasonSchema,
  })
  .strict();

export const revokeLicenseSchema = z.object({ reason: reasonSchema }).strict();

export const setupStepSchema = z
  .object({
    step: z.enum(["domain", "branding", "identity", "mfa", "license", "backup"]),
    status: z.enum(["pending", "done", "skipped"]),
    choice: z.string().trim().max(200).optional(),
    detail: z.string().trim().max(1000).optional(),
    reason: reasonSchema,
  })
  .strict();

export const setupStepResponseSchema = z
  .object({
    step: z.string(),
    status: z.enum(["pending", "done", "skipped"]),
    choice: z.string().nullable(),
    detail: z.string().nullable(),
    updated_at: z.string(),
    updated_by: z.string().nullable(),
  })
  .strict();

export const setupCompleteSchema = z.object({ reason: reasonSchema }).strict();

export const backupRowSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["full", "incremental"]),
    location: z.string(),
    size_bytes: z.number().int().nullable(),
    checksum: z.string().nullable(),
    status: z.enum(["ok", "failed", "running"]),
    started_at: z.string(),
    finished_at: z.string().nullable(),
    recorded_at: z.string(),
    recorded_by: z.string().nullable(),
  })
  .strict();

export const restoreRowSchema = z
  .object({
    id: z.string(),
    backup_id: z.string(),
    kind: z.enum(["drill", "restore"]),
    status: z.enum(["requested", "ok", "failed"]),
    requested_at: z.string(),
    finished_at: z.string().nullable(),
    note: z.string().nullable(),
    requested_by: z.string().nullable(),
  })
  .strict();

export const recordBackupSchema = z
  .object({
    kind: z.enum(["full", "incremental"]),
    location: z.string().trim().min(1).max(500),
    size_bytes: z.number().int().min(0).nullable().optional(),
    checksum: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{64}$/)
      .nullable()
      .optional(),
    status: z.enum(["ok", "failed", "running"]),
    reason: reasonSchema,
  })
  .strict();

export const recordDrillSchema = z
  .object({
    result: z.enum(["ok", "failed"]),
    note: z.string().trim().max(1000).optional(),
    reason: reasonSchema,
  })
  .strict();

export const requestRestoreSchema = z.object({ reason: reasonSchema }).strict();

const auditExportRowSchema = z
  .object({
    id: z.string(),
    since: z.string(),
    until: z.string(),
    format: z.enum(["json", "csv"]),
    first_id: z.number().int(),
    last_id: z.number().int(),
    row_count: z.number().int(),
    sha256: z.string().length(64),
    exported_at: z.string(),
    exported_by: z.string().nullable(),
  })
  .strict();

const auditSealRowSchema = z
  .object({
    id: z.string(),
    sealed_from: z.string(),
    sealed_to: z.string(),
    first_id: z.number().int(),
    last_id: z.number().int(),
    row_count: z.number().int(),
    sha256: z.string().length(64),
    sealed_at: z.string(),
    sealed_by: z.string().nullable(),
  })
  .strict();

export const auditExportsResponseSchema = z
  .object({ exports: z.array(auditExportRowSchema), seals: z.array(auditSealRowSchema) })
  .strict();

export const auditExportSchema = z
  .object({
    since: z.string().datetime({ offset: true }),
    until: z.string().datetime({ offset: true }),
    format: z.enum(["json", "csv"]),
    reason: reasonSchema,
  })
  .strict();

export const auditExportResponseSchema = z
  .object({
    export_id: z.string(),
    since: z.string(),
    until: z.string(),
    format: z.enum(["json", "csv"]),
    row_count: z.number().int(),
    sha256: z.string().length(64),
    rows: z.array(
      z.object({
        id: z.number().int(),
        at: z.string(),
        actor_id: z.string().nullable(),
        action: z.string(),
        entity_type: z.string(),
        entity_id: z.string().nullable(),
        reason: z.string().nullable(),
        // The hashed canonical row includes before/after (9964), so the export
        // carries them: an external auditor can recompute the checksum.
        before: z.unknown().nullable(),
        after: z.unknown().nullable(),
      }),
    ),
  })
  .strict();

export const auditExportVerifySchema = z.object({ reason: reasonSchema }).strict();

export const auditExportVerifyResponseSchema = z
  .object({
    export_id: z.string(),
    matches: z.boolean(),
    stored_sha256: z.string().length(64),
    recomputed_sha256: z.string().length(64),
    stored_row_count: z.number().int(),
    row_count: z.number().int(),
  })
  .strict();

export const auditSealSchema = z.object({ reason: reasonSchema }).strict();

const slaHoursSchema = z.object({
  critical: z.number().int().min(1).max(720),
  high: z.number().int().min(1).max(720),
  medium: z.number().int().min(1).max(720),
  low: z.number().int().min(1).max(720),
});

export const slaPolicySchema = z
  .object({
    plan: z.enum(["standard", "premium"]),
    response_hours_critical: z.number().int(),
    response_hours_high: z.number().int(),
    response_hours_medium: z.number().int(),
    response_hours_low: z.number().int(),
    resolution_hours_critical: z.number().int(),
    resolution_hours_high: z.number().int(),
    resolution_hours_medium: z.number().int(),
    resolution_hours_low: z.number().int(),
    business_hours: z.string(),
    channels: z.array(z.enum(["in_app", "email", "phone"])),
    updated_at: z.string(),
  })
  .strict();

export const slaResponseSchema = z
  .object({ default_plan: z.enum(["standard", "premium"]), policies: z.array(slaPolicySchema) })
  .strict();

export const saveSlaSchema = z
  .object({
    response_hours: slaHoursSchema,
    resolution_hours: slaHoursSchema,
    business_hours: z.string().trim().min(1).max(200),
    channels: z.array(z.enum(["in_app", "email", "phone"])),
    is_default: z.boolean().optional(),
    reason: reasonSchema,
  })
  .strict();

export const supportCaseSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    severity: z.enum(["critical", "high", "medium", "low"]),
    status: z.enum(["open", "in_progress", "waiting", "resolved", "closed"]),
    description: z.string().nullable(),
    response_due_at: z.string(),
    resolution_due_at: z.string(),
    opened_at: z.string(),
    opened_by: z.string().nullable(),
    resolved_at: z.string().nullable(),
    breached: z.boolean(),
  })
  .strict();

export const openCaseSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    severity: z.enum(["critical", "high", "medium", "low"]),
    description: z.string().trim().max(2000).optional(),
    reason: reasonSchema,
  })
  .strict();

export const setCaseStatusSchema = z
  .object({
    status: z.enum(["open", "in_progress", "waiting", "resolved", "closed"]),
    note: z.string().trim().max(1000).optional(),
    reason: reasonSchema,
  })
  .strict();

/** Signed-update trust (migration 9967, settings sales.update_trust): signed updates required and
 * downgrades refused by default; only the trusted key fingerprint is stored, never a private key. */
export const salesUpdateTrustSettingsSchema = z
  .object({
    require_signed_updates: z.boolean(),
    trusted_key_fingerprint: z
      .string()
      .trim()
      .transform((s) => s.toLowerCase())
      .pipe(z.string().regex(/^([0-9a-f]{64})?$/)),
    allow_downgrade: z.boolean(),
    notify_on_reject: z.boolean(),
    key_rotation_note: z.string().trim().max(500),
  })
  .strict();

export const saveSalesUpdateTrustSettingsSchema = z
  .object({
    settings: salesUpdateTrustSettingsSchema,
    reason: z.string().trim().min(3).max(1000),
    version: z.number().int().optional(),
  })
  .strict();

export const salesUpdateTrustSettingsStateSchema = z
  .object({
    settings: salesUpdateTrustSettingsSchema,
    version: z.number().int(),
    updated_at: z.string().nullable(),
  })
  .strict();

/** Signed-license protection (migration 9968, settings sales.protection): vendor-signed license
 * gates and the protection screen. Gates refuse only new use; there is no kill-key. */
export const salesProtectionSettingsSchema = z
  .object({
    enabled: z.boolean(),
    require_signed_license: z.boolean(),
    enforce_seats: z.boolean(),
    enforce_modules: z.boolean(),
    enforce_expiry: z.boolean(),
    enforce_installation_binding: z.boolean(),
    require_installation_binding: z.boolean(),
    warn_days: z.number().int().min(0).max(365),
    notify_on_reject: z.boolean(),
    notify_on_gate: z.boolean(),
    notify_on_import: z.boolean(),
    notify_license_expiry: z.boolean(),
    integrity_status: z.enum(["unknown", "ok", "mismatch", "not_configured"]),
    integrity_detail: z.string().trim().max(1000),
    integrity_checked_at: z.string().nullable(),
    // Optional on save: the screen does not send them; the database door
    // preserves the stored evaluation state (999601).
    evaluation_days: z.number().int().min(0).max(365).optional(),
    evaluation_started_at: z.string().nullable().optional(),
  })
  .strict();

export const saveSalesProtectionSettingsSchema = z
  .object({
    settings: salesProtectionSettingsSchema,
    reason: z.string().trim().min(3).max(1000),
    version: z.number().int().optional(),
  })
  .strict();

export const salesProtectionSettingsStateSchema = z
  .object({
    settings: salesProtectionSettingsSchema,
    version: z.number().int(),
    updated_at: z.string().nullable(),
  })
  .strict();

/** Import a vendor-signed license document {payload, signature} (Ed25519, verified offline). */
export const importSignedLicenseSchema = z
  .object({
    document: z.record(z.string(), z.unknown()),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

/** Verify-before-activate (license completion, migration 99810): a text key, a signed
 * document, or both, checked without any write. The key is hashed in the service and
 * only its fingerprint prefix is returned; a text key alone never proves the vendor. */
export const verifyLicenseSchema = z
  .object({
    key: licenseKeySchema.optional(),
    document: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((b) => b.key !== undefined || b.document !== undefined, {
    message: "Give a license key, a signed license document, or both to verify.",
  });

export const licenseExpiryJobSchema = z
  .object({ enabled: z.boolean(), reason: reasonSchema })
  .strict();
