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
  return useSalesMutation<SalesReadinessAuditExport, SalesReadinessAuditExportInput>((body) =>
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
