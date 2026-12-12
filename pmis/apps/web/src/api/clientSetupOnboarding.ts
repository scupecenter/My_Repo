import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, downloadFile } from './client';

/**
 * Client Setup (Settings > Client Setup, contract 0.15.10870, migration 10870): migration / import of a client's
 * existing data and the commercial go-live checklist. Both features are off by default and System Admin only;
 * settings writes carry a reason and the read version as If-Match, like the other settings screens.
 * Types are local to this module (the contract is the source of truth, DESIGN.md of DD-G7).
 */
const BASE = '/settings/client-setup';
const refresh = (qc: QueryClient, ...ks: string[]) => ks.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));

// ---------------------------------------------------------------- migration / import
export type ClientImportEntity = 'sites' | 'users' | 'companies' | 'document_types';
export type ClientImportFormat = 'csv' | 'tsv' | 'json' | 'xlsx';
export type DuplicatePolicy = 'skip' | 'update' | 'fail';

export interface MigrationImportSettings {
  enabled: boolean;
  allowed_entities: ClientImportEntity[];
  max_rows: number;
  max_file_mb: number;
  duplicate_policy: DuplicatePolicy;
  allow_update_existing: boolean;
  require_reason: boolean;
  allow_undo: boolean;
  default_region_code: string | null;
  notify_on_complete: boolean;
  version: number;
  can_edit: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
}
export type MigrationImportSettingsInput = Omit<MigrationImportSettings, 'version' | 'can_edit' | 'updated_at' | 'updated_by'>;

export interface ClientImportField { code: string; required: boolean; type: string }
export interface ClientImportEntityDef { entity: ClientImportEntity; natural_key: string; fields: ClientImportField[] }

export interface ClientImportCounts { total: number; create: number; update: number; skip: number; error: number }
export interface ClientImportRow {
  row_no: number;
  source_key: string | null;
  action: string;
  status: string;
  errors: unknown;
  mapped: Record<string, unknown> | null;
  target_id: string | null;
}
export interface ClientImportRun {
  id: string;
  entity: ClientImportEntity;
  source_name: string;
  file_name: string;
  format: ClientImportFormat;
  status: string;
  mapping: Record<string, string>;
  counts: ClientImportCounts;
  rows?: ClientImportRow[];
  row_total?: number;
  version: number;
  created_at: string;
  created_by: { id: string; display_name: string } | null;
}
export interface ClientImportPreviewInput {
  entity: ClientImportEntity;
  source_name: string;
  file_name: string;
  format: ClientImportFormat;
  content_text?: string;
  content_base64?: string;
  mapping: Record<string, string>;
  reason: string;
}

export const useMigrationImportSettings = () =>
  useQuery({ queryKey: ['client-setup-import-settings'], retry: false, queryFn: () => api.get<MigrationImportSettings>(`${BASE}/migration-import`) });
export const useSetMigrationImportSettings = () => {
  const qc = useQueryClient();
  return useMutation<MigrationImportSettings, ApiError, { version: number; reason: string } & MigrationImportSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put(`${BASE}/migration-import`, { version, body }),
    onSettled: () => refresh(qc, 'client-setup-import-settings', 'client-setup-import-entities'),
  });
};
export const useClientImportEntities = () =>
  useQuery({ queryKey: ['client-setup-import-entities'], retry: false, queryFn: () => api.get<{ items: ClientImportEntityDef[] }>(`${BASE}/migration-import/entities`) });
export const useClientImportRuns = (limit = 20, offset = 0) =>
  useQuery({
    queryKey: ['client-setup-import-runs', limit, offset], retry: false,
    queryFn: () => api.get<{ items: ClientImportRun[]; total: number }>(`${BASE}/migration-import/runs`, { query: { limit, offset } }),
  });
export const useClientImportRun = (id: string | null, rowsLimit = 200, rowsOffset = 0, rowStatus?: string) =>
  useQuery({
    queryKey: ['client-setup-import-run', id, rowsLimit, rowsOffset, rowStatus], retry: false, enabled: !!id,
    queryFn: () => api.get<ClientImportRun>(`${BASE}/migration-import/runs/${id}`, { query: { rows_limit: rowsLimit, rows_offset: rowsOffset, row_status: rowStatus } }),
  });
export const usePreviewClientImport = () => {
  const qc = useQueryClient();
  return useMutation<ClientImportRun, ApiError, ClientImportPreviewInput>({
    mutationFn: (body) => api.post(`${BASE}/migration-import/runs`, { body }),
    onSettled: () => refresh(qc, 'client-setup-import-runs'),
  });
};
export const useApplyClientImport = () => {
  const qc = useQueryClient();
  return useMutation<ClientImportRun, ApiError, { id: string; version: number; reason: string }>({
    mutationFn: ({ id, version, reason }) => api.post(`${BASE}/migration-import/runs/${id}/apply`, { version, body: { reason } }),
    onSettled: () => refresh(qc, 'client-setup-import-runs', 'client-setup-import-run', 'client-setup-checklist-items'),
  });
};
export const useUndoClientImport = () => {
  const qc = useQueryClient();
  return useMutation<ClientImportRun, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/migration-import/runs/${id}/undo`, { body: { reason } }),
    onSettled: () => refresh(qc, 'client-setup-import-runs', 'client-setup-import-run', 'client-setup-checklist-items'),
  });
};
/** The per-row report of a run, downloaded with the session cookie (the server audits the read). */
export const downloadClientImportReport = (id: string) => downloadFile(`${BASE}/migration-import/runs/${id}/report.csv`);

// ---------------------------------------------------------------- commercial checklist
export type ChecklistStatus = 'pending' | 'in_progress' | 'done' | 'blocked' | 'not_applicable';
export interface CommercialChecklistSettings {
  enabled: boolean;
  require_owner: boolean;
  require_evidence: boolean;
  notify_overdue: boolean;
  overdue_grace_days: number;
  allow_custom_steps: boolean;
  version: number;
  can_edit: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
}
export type CommercialChecklistSettingsInput = Omit<CommercialChecklistSettings, 'version' | 'can_edit' | 'updated_at' | 'updated_by'>;

export interface ChecklistItem {
  id: string;
  step_key: string;
  title_en: string;
  title_ar: string;
  description_en: string | null;
  description_ar: string | null;
  sort_order: number;
  status: ChecklistStatus;
  owner_id: string | null;
  owner_name: string | null;
  due_date: string | null;
  completed_at: string | null;
  completed_by: { id: string; display_name: string } | null;
  evidence_link: string | null;
  notes: string | null;
  verify: { state: 'verified' | 'not_verified' | 'manual'; detail: string | null };
  version: number;
  updated_at: string;
}
export interface ChecklistSummary { total: number; done: number; blocked: number; overdue: number; percent: number }
export interface ChecklistItems { items: ChecklistItem[]; summary: ChecklistSummary }
export interface ChecklistItemPatch {
  status?: ChecklistStatus;
  owner_id?: string | null;
  due_date?: string | null;
  evidence_link?: string | null;
  notes?: string | null;
}
export interface ChecklistCustomStep {
  step_key: string;
  title_en: string;
  title_ar: string;
  description_en?: string | null;
  description_ar?: string | null;
  sort_order?: number;
}

export const useCommercialChecklistSettings = () =>
  useQuery({ queryKey: ['client-setup-checklist-settings'], retry: false, queryFn: () => api.get<CommercialChecklistSettings>(`${BASE}/commercial-checklist`) });
export const useSetCommercialChecklistSettings = () => {
  const qc = useQueryClient();
  return useMutation<CommercialChecklistSettings, ApiError, { version: number; reason: string } & CommercialChecklistSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put(`${BASE}/commercial-checklist`, { version, body }),
    onSettled: () => refresh(qc, 'client-setup-checklist-settings', 'client-setup-checklist-items'),
  });
};
export const useChecklistItems = () =>
  useQuery({ queryKey: ['client-setup-checklist-items'], retry: false, queryFn: () => api.get<ChecklistItems>(`${BASE}/commercial-checklist/items`) });
export const useCreateChecklistItem = () => {
  const qc = useQueryClient();
  return useMutation<ChecklistItem, ApiError, ChecklistCustomStep & { reason: string }>({
    mutationFn: (body) => api.post(`${BASE}/commercial-checklist/items`, { body }),
    onSettled: () => refresh(qc, 'client-setup-checklist-items'),
  });
};
export const usePatchChecklistItem = () => {
  const qc = useQueryClient();
  return useMutation<ChecklistItem, ApiError, { id: string; version: number; reason: string } & ChecklistItemPatch>({
    mutationFn: ({ id, ...body }) => api.patch(`${BASE}/commercial-checklist/items/${id}`, { body }),
    onSettled: () => refresh(qc, 'client-setup-checklist-items'),
  });
};
export const useResetChecklist = () => {
  const qc = useQueryClient();
  return useMutation<ChecklistItems, ApiError, { reason: string }>({
    mutationFn: (body) => api.post(`${BASE}/commercial-checklist/reset`, { body }),
    onSettled: () => refresh(qc, 'client-setup-checklist-items'),
  });
};
