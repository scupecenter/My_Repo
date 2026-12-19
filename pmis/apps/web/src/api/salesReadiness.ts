import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-5 (migrations 9960-9965): the sales-readiness surface (installer, license, setup wizard, backup/restore, audit export, support/SLA). */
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

/** Reload every sales-readiness query through the query client (pages never fetch directly). */
export function useSalesReadinessReload() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [KEY] });
}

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

/** License entitlements, vendor support and offline packages (migration 9966, settings sales.entitlements, off by default).
 * Types come from the OpenAPI components (schema.d.ts), not hand copies. */
export type SalesEntitlementsSettings = S["SalesEntitlementsSettings"];
export type SalesEntitlementsSettingsState = S["SalesEntitlementsSettingsState"];
export type SalesEntitlementsSettingsInput = S["SalesEntitlementsSettingsInput"];
export type SalesEntitlementsState = S["SalesEntitlementsState"];
export type SalesEntitlementsSaveInput = S["SalesEntitlementsSaveInput"];
export type SalesEntitlementsSaveResult = S["SalesEntitlementsSaveResult"];
export const useSalesEntitlementsSettings = () =>
  useQuery({ queryKey: [KEY, "entitlements-settings"],
    queryFn: () => api.get<SalesEntitlementsSettingsState>("/sales-readiness/entitlements/settings") });
export const useSalesEntitlements = (enabled: boolean) =>
  useQuery({ queryKey: [KEY, "entitlements"], enabled,
    queryFn: () => api.get<SalesEntitlementsState>("/sales-readiness/entitlements") });
export function useSaveSalesEntitlementsSettings() {
  return useSalesMutation<SalesEntitlementsSettingsState, SalesEntitlementsSettingsInput>((body) =>
    api.put("/sales-readiness/entitlements/settings", { body }));
}
export function useSaveSalesEntitlements(kind: string) {
  return useSalesMutation<SalesEntitlementsSaveResult, SalesEntitlementsSaveInput>((body) =>
    api.post(`/sales-readiness/entitlements/${kind}`, { body }));
}

/** Signed-update trust (migration 9967, settings sales.update_trust): signed updates required and
 * downgrades refused by default; only the trusted key fingerprint is entered or shown. */
export type SalesUpdateTrustSettings = S["SalesUpdateTrustSettings"];
export type SalesUpdateTrustSettingsState = S["SalesUpdateTrustSettingsState"];
export type SalesUpdateTrustSettingsInput = S["SalesUpdateTrustSettingsInput"];
export const useSalesUpdateTrustSettings = () =>
  useQuery({ queryKey: [KEY, "update-trust-settings"],
    queryFn: () => api.get<SalesUpdateTrustSettingsState>("/sales-readiness/update-trust/settings") });
export function useSaveSalesUpdateTrustSettings() {
  return useSalesMutation<SalesUpdateTrustSettingsState, SalesUpdateTrustSettingsInput>((body) =>
    api.put("/sales-readiness/update-trust/settings", { body }));
}

/** Signed-license protection + protection screen (migration 9968, settings sales.protection):
 * vendor-signed license gates (seats/modules/expiry plus grace, new use only, no kill-key),
 * version, update-key fingerprint, integrity status and the rejection/tamper log. */
export type SalesProtectionSettings = S["SalesProtectionSettings"];
export type SalesProtectionSettingsState = S["SalesProtectionSettingsState"];
export type SalesProtectionSettingsInput = S["SalesProtectionSettingsInput"];
export type SalesProtectionStatus = S["SalesProtectionStatus"];
export type SalesImportSignedLicenseInput = S["SalesImportSignedLicenseInput"];
export type SalesImportSignedLicenseResult = S["SalesImportSignedLicenseResult"];
export const useSalesProtection = () =>
  useQuery({ queryKey: [KEY, "protection"],
    queryFn: () => api.get<SalesProtectionStatus>("/sales-readiness/protection") });
export const useSalesProtectionSettings = () =>
  useQuery({ queryKey: [KEY, "protection-settings"],
    queryFn: () => api.get<SalesProtectionSettingsState>("/sales-readiness/protection/settings") });
export function useSaveSalesProtectionSettings() {
  return useSalesMutation<SalesProtectionSettingsState, SalesProtectionSettingsInput>((body) =>
    api.put("/sales-readiness/protection/settings", { body }));
}
export function useImportSignedLicense() {
  return useSalesMutation<SalesImportSignedLicenseResult, SalesImportSignedLicenseInput>((body) =>
    api.post("/sales-readiness/license/import-signed", { body }));
}

/** License completion (9981): verify before activate/import (no write), and the
 * license-expiry notice switch inside the license section. */
export type SalesLicenseVerifyInput = S["SalesLicenseVerifyInput"];
export type SalesLicenseVerifyResult = S["SalesLicenseVerifyResult"];
export type SalesLicenseExpiryJob = S["SalesLicenseExpiryJob"];
export type SalesLicenseExpiryJobInput = S["SalesLicenseExpiryJobInput"];
export function useVerifySalesLicense() {
  return useMutation<SalesLicenseVerifyResult, ApiError, SalesLicenseVerifyInput>({
    mutationFn: (body) => api.post("/sales-readiness/license/verify", { body }),
  });
}
export const useSalesLicenseExpiryJob = () =>
  useQuery({ queryKey: [KEY, "license-expiry-job"],
    queryFn: () => api.get<SalesLicenseExpiryJob>("/sales-readiness/license/expiry-job") });
export function useSetSalesLicenseExpiryJob() {
  return useSalesMutation<SalesLicenseExpiryJob, SalesLicenseExpiryJobInput>((body) =>
    api.put("/sales-readiness/license/expiry-job", { body }), [[KEY, "license-expiry-job"]]);
}
