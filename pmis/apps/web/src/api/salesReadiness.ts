import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-5 (migrations 9661-9666): the sales-readiness surface (installer, license, setup wizard, backup/restore, audit export, support/SLA). */
export type SalesReadinessStatus = S["SalesReadinessStatus"];
export type SalesReadinessInstallerRun = S["SalesReadinessInstallerRun"];
export type SalesReadinessLicense = S["SalesReadinessLicense"];
export type SalesReadinessSetup = S["SalesReadinessSetup"];
export type SalesReadinessBackups = S["SalesReadinessBackups"];
export type SalesReadinessBackup = S["SalesReadinessBackup"];
export type SalesReadinessRestore = S["SalesReadinessRestore"];
export type SalesReadinessAuditExports = S["SalesReadinessAuditExports"];
export type SalesReadinessAuditExport = S["SalesReadinessAuditExport"];
export type SalesReadinessAuditExportResult = S["SalesReadinessAuditExportResult"];
export type SalesReadinessSla = S["SalesReadinessSla"];
export type SalesReadinessSlaPolicy = S["SalesReadinessSlaPolicy"];
export type SalesReadinessCase = S["SalesReadinessCase"];
export type SalesReadinessRecordRunInput = S["SalesReadinessRecordRunInput"];
export type SalesReadinessActivateLicenseInput = S["SalesReadinessActivateLicenseInput"];
export type SalesReadinessSetupStepInput = S["SalesReadinessSetupStepInput"];
export type SalesReadinessRecordBackupInput = S["SalesReadinessRecordBackupInput"];
export type SalesReadinessRecordDrillInput = S["SalesReadinessRecordDrillInput"];
export type SalesReadinessAuditExportInput = S["SalesReadinessAuditExportInput"];
export type SalesReadinessSaveSlaInput = S["SalesReadinessSaveSlaInput"];
export type SalesReadinessOpenCaseInput = S["SalesReadinessOpenCaseInput"];
export type SalesReadinessSetCaseStatusInput = S["SalesReadinessSetCaseStatusInput"];
export type SalesReadinessReasonInput = S["SalesReadinessReasonInput"];

const KEY = "salesReadiness";

export const useSalesReadinessStatus = () =>
  useQuery({ queryKey: [KEY, "status"], queryFn: () => api.get<SalesReadinessStatus>("/sales-readiness/status") });

export const useSalesInstallerRuns = () =>
  useQuery({ queryKey: [KEY, "runs"], queryFn: () => api.get<SalesReadinessInstallerRun[]>("/sales-readiness/installation/runs") });

export const useSalesBackups = () =>
  useQuery({ queryKey: [KEY, "backups"], queryFn: () => api.get<SalesReadinessBackups>("/sales-readiness/backups") });

export const useSalesAuditExports = () =>
  useQuery({ queryKey: [KEY, "audit"], queryFn: () => api.get<SalesReadinessAuditExports>("/sales-readiness/audit/exports") });

export const useSalesSla = () =>
  useQuery({ queryKey: [KEY, "sla"], queryFn: () => api.get<SalesReadinessSla>("/sales-readiness/support/sla") });

export const useSalesCases = () =>
  useQuery({ queryKey: [KEY, "cases"], queryFn: () => api.get<SalesReadinessCase[]>("/sales-readiness/support/cases") });

function useSalesMutation<T, V>(fn: (v: V) => Promise<T>, keys: string[][] = []) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      for (const k of keys) void qc.invalidateQueries({ queryKey: k });
    },
  });
}

export function useRecordSalesRun() {
  return useSalesMutation<SalesReadinessInstallerRun, SalesReadinessRecordRunInput>((body) =>
    api.post("/sales-readiness/installation/runs", { body }),
  );
}

export function useActivateSalesLicense() {
  return useSalesMutation<SalesReadinessLicense, SalesReadinessActivateLicenseInput>((body) =>
    api.post("/sales-readiness/license/activate", { body }),
  );
}

export function useRevokeSalesLicense() {
  return useSalesMutation<SalesReadinessLicense, SalesReadinessReasonInput>((body) =>
    api.post("/sales-readiness/license/revoke", { body }),
  );
}

export function useRecordSalesSetupStep() {
  return useSalesMutation<SalesReadinessSetup, SalesReadinessSetupStepInput>((body) =>
    api.post("/sales-readiness/setup/step", { body }),
  );
}

export function useCompleteSalesSetup() {
  return useSalesMutation<SalesReadinessSetup, SalesReadinessReasonInput>((body) =>
    api.post("/sales-readiness/setup/complete", { body }),
  );
}

export function useRecordSalesBackup() {
  return useSalesMutation<SalesReadinessBackup, SalesReadinessRecordBackupInput>((body) =>
    api.post("/sales-readiness/backups/record", { body }),
  );
}

export function useRecordSalesBackupDrill(backupId: string) {
  return useSalesMutation<SalesReadinessRestore, SalesReadinessRecordDrillInput>((body) =>
    api.post(`/sales-readiness/backups/${backupId}/drill`, { body }),
  );
}

export function useRequestSalesBackupRestore(backupId: string) {
  return useSalesMutation<SalesReadinessRestore, SalesReadinessReasonInput>((body) =>
    api.post(`/sales-readiness/backups/${backupId}/restore-request`, { body }),
  );
}

export function useExportSalesAudit() {
  return useSalesMutation<SalesReadinessAuditExportResult, SalesReadinessAuditExportInput>((body) =>
    api.post("/sales-readiness/audit/export", { body }),
  );
}

export function useVerifySalesAuditExport(exportId: string) {
  return useSalesMutation<{ matches: boolean }, SalesReadinessReasonInput>((body) =>
    api.post(`/sales-readiness/audit/exports/${exportId}/verify`, { body }),
  );
}

export function useSealSalesAudit() {
  return useSalesMutation<unknown, SalesReadinessReasonInput>((body) =>
    api.post("/sales-readiness/audit/seal", { body }),
  );
}

export function useSaveSalesSla(plan: string) {
  return useSalesMutation<SalesReadinessSlaPolicy, SalesReadinessSaveSlaInput>((body) =>
    api.put(`/sales-readiness/support/sla/${plan}`, { body }),
  );
}

export function useOpenSalesCase() {
  return useSalesMutation<SalesReadinessCase, SalesReadinessOpenCaseInput>((body) =>
    api.post("/sales-readiness/support/cases", { body }),
  );
}

export function useSetSalesCaseStatus(caseId: string) {
  return useSalesMutation<SalesReadinessCase, SalesReadinessSetCaseStatusInput>((body) =>
    api.patch(`/sales-readiness/support/cases/${caseId}`, { body }),
  );
}

/** License entitlements, vendor support and offline packages (migration 9935, settings sales.entitlements, off by default). */
interface SalesEntitlementsSettings {
  enabled: boolean; enforce_seats: boolean; enforce_modules: boolean; grace_days: number;
  offline_activation: boolean; diagnostics_include: string[]; vendor_name: string;
  vendor_support_email: string; vendor_support_phone: string; support_contract_ref: string;
  support_contract_expires_at: string | null; package_signing_key_fingerprint: string;
  notify_license_expiry: boolean; notify_support_contract_expiry: boolean; notify_package: boolean;
}
interface SalesEntitlementsState {
  settings: SalesEntitlementsSettings; edition: string | null; seat_limit: number | null;
  seats_used: number; seats_remaining: number | null; seat_limit_exceeded: boolean;
  modules: string[]; activation_mode: string; expires_at: string | null; grace_days: number;
  in_grace: boolean;
  support_contracts: Record<string, unknown>[]; diagnostics_packages: Record<string, unknown>[];
  offline_packages: Record<string, unknown>[];
}
export const useSalesEntitlementsSettings = () =>
  useQuery({ queryKey: [KEY, "entitlements-settings"],
    queryFn: () => api.get<{ settings: SalesEntitlementsSettings; version: number }>("/sales-readiness/entitlements/settings") });
export const useSalesEntitlements = (enabled: boolean) =>
  useQuery({ queryKey: [KEY, "entitlements"], enabled,
    queryFn: () => api.get<SalesEntitlementsState>("/sales-readiness/entitlements") });
export function useSaveSalesEntitlementsSettings() {
  return useSalesMutation<{ settings: SalesEntitlementsSettings; version: number },
    { settings: SalesEntitlementsSettings; reason: string; version?: number }>((body) =>
    api.put("/sales-readiness/entitlements/settings", { body }));
}
export function useSaveSalesEntitlements(kind: string) {
  return useSalesMutation<{ id: string; version: number }, { record: Record<string, unknown>; reason: string }>((body) =>
    api.post(`/sales-readiness/entitlements/${kind}`, { body }));
}

/** Signed-update trust (migration 9936, settings sales.update_trust): signed updates required and
 * downgrades refused by default; only the trusted key fingerprint is entered or shown. */
interface SalesUpdateTrustSettings {
  require_signed_updates: boolean; trusted_key_fingerprint: string;
  allow_downgrade: boolean; notify_on_reject: boolean; key_rotation_note: string;
}
export const useSalesUpdateTrustSettings = () =>
  useQuery({ queryKey: [KEY, "update-trust-settings"],
    queryFn: () => api.get<{ settings: SalesUpdateTrustSettings; version: number }>("/sales-readiness/update-trust/settings") });
export function useSaveSalesUpdateTrustSettings() {
  return useSalesMutation<{ settings: SalesUpdateTrustSettings; version: number },
    { settings: SalesUpdateTrustSettings; reason: string; version?: number }>((body) =>
    api.put("/sales-readiness/update-trust/settings", { body }));
}

/** Signed-license protection + protection screen (migration 9937, settings sales.protection):
 * vendor-signed license gates (seats/modules/expiry plus grace, new use only, no kill-key),
 * version, update-key fingerprint, integrity status and the rejection/tamper log. */
interface SalesProtectionSettings {
  enabled: boolean; require_signed_license: boolean; enforce_seats: boolean;
  enforce_modules: boolean; enforce_expiry: boolean; warn_days: number;
  notify_on_reject: boolean; notify_on_gate: boolean; notify_on_import: boolean;
  notify_license_expiry: boolean; integrity_status: string; integrity_detail: string;
  integrity_checked_at: string | null;
}
interface SalesProtectionStatus {
  settings: SalesProtectionSettings;
  installed_version: string | null; installed_at: string | null;
  update_trust: SalesUpdateTrustSettings;
  vendor_key_installed: boolean; vendor_key_fingerprint: string | null;
  license: {
    status: string; signed: boolean; license_id: string | null; issued_to: string | null;
    edition: string | null; seat_limit: number | null; seats_used: number;
    seats_remaining: number | null; modules: string[]; expires_at: string | null;
    grace_days: number; grace_ends_at: string | null; verified_at: string | null;
    signing_key_fingerprint: string | null; signature_fingerprint_prefix: string | null;
    warnings: string[];
  };
  integrity: { status: string; detail: string; checked_at: string | null; source: string };
  events: { id: string; kind: string; detail: string; fingerprint_prefix: string | null;
    actor_id: string | null; created_at: string }[];
}
export const useSalesProtection = () =>
  useQuery({ queryKey: [KEY, "protection"],
    queryFn: () => api.get<SalesProtectionStatus>("/sales-readiness/protection") });
export const useSalesProtectionSettings = () =>
  useQuery({ queryKey: [KEY, "protection-settings"],
    queryFn: () => api.get<{ settings: SalesProtectionSettings; version: number }>("/sales-readiness/protection/settings") });
export function useSaveSalesProtectionSettings() {
  return useSalesMutation<{ settings: SalesProtectionSettings; version: number },
    { settings: SalesProtectionSettings; reason: string; version?: number }>((body) =>
    api.put("/sales-readiness/protection/settings", { body }));
}
export function useImportSignedLicense() {
  return useSalesMutation<{ license: SalesProtectionStatus["license"]; already_imported: boolean },
    { document: Record<string, unknown>; reason: string }>((body) =>
    api.post("/sales-readiness/license/import-signed", { body }));
}
