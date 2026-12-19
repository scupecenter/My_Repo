import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, ApiError, downloadFile } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type MasterImportRun = S['MasterImportRun'];
export type MasterImportDiff = S['MasterImportDiff'];
export type MasterImportOutcome = S['MasterImportOutcome'];
export type TemplateMapping = S['TemplateMapping'];
export type TemplateTaskField = S['TemplateTaskField'];
export type TemplateMappingChange = S['TemplateMappingChange'];
export type TemplateMappingResult = S['TemplateMappingResult'];
export type ImportAlias = S['ImportAlias'];
export type ImportAliasInput = S['ImportAliasInput'];
export type IntakeRow = S['IntakeRow'];
export type IntakeQueue = S['IntakeQueue'];
export type IntakeStageInput = S['IntakeStageInput'];
export type IntakeStageResult = S['IntakeStageResult'];
export type IntakeDecideInput = S['IntakeDecideInput'];
export type IntakeDecideResult = S['IntakeDecideResult'];
type Page<T> = { items: T[]; page: { limit: number; next_cursor: string | null } };

export type DiffFilters = { kind: string; reason: string; resolution: string; site_code: string; filter?: string };

/** Q1 / Q211 (contract 0.12.8): the legacy Master import runs (System Admin or a delegate of templates administer). */
/** 12621: the mandatory PMO linkage of a reconciliation run. */
export type PmoLinkage = { project_ref: string; plan_item_ref: string; pmo_request_ref: string; responsible_ref: string; due_date: string };
export const useMasterRuns = (projectRef?: string) => useQuery({ queryKey: ['master-runs', projectRef ?? ''], retry: false, queryFn: () => api.get<Page<MasterImportRun>>('/master-import/runs', { query: { limit: 50, ...(projectRef ? { project_ref: projectRef } : {}) } }) });
export type MasterImportRunProgress = S['MasterImportRunProgress'];
/** 0.14.6: how often an applied run whose batches are sent in the background is read again. */
export const RUN_POLL = { ms: 3000 };
/** The run; while its batches are sent in the background (`progress.state` running) it is read again every 3 s, and the batch lists once more when it ends. */
export function useMasterRun(id: string | undefined) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['master-run', id], enabled: !!id, retry: false, queryFn: () => api.get<MasterImportRun>(`/master-import/runs/${id}`),
    // 0.15.3: a big file is compared in the background (status staging): read again until it is previewed (or failed)
    // 0.15.5: a big file is applied in the background (status applying): read again until it is applied (or previewed again after a failure)
    refetchInterval: (x) => (x.state.data?.progress?.state === 'running' || x.state.data?.status === 'staging' || x.state.data?.status === 'applying' ? RUN_POLL.ms : false),
  });
  const was = useRef<string | undefined>(undefined);
  const st = q.data?.progress?.state;
  useEffect(() => {
    if (was.current === 'running' && st && st !== 'running') {
      void qc.invalidateQueries({ queryKey: ['import-batches'] });
      void qc.invalidateQueries({ queryKey: ['master-runs'] });
    }
    was.current = st;
  }, [st, qc]);
  const status = q.data?.status;
  const wasStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wasStatus.current === 'staging' && status && status !== 'staging') {
      void qc.invalidateQueries({ queryKey: ['master-diffs', id] });
      void qc.invalidateQueries({ queryKey: ['master-runs'] });
    }
    if (wasStatus.current === 'applying' && status && status !== 'applying') {
      void qc.invalidateQueries({ queryKey: ['master-runs'] });
      void qc.invalidateQueries({ queryKey: ['import-batches'] });
    }
    wasStatus.current = status;
  }, [status, id, qc]);
  return q;
}
export const useMasterDiffs = (id: string | undefined, f: DiffFilters) =>
  useQuery({
    queryKey: ['master-diffs', id, f], enabled: !!id, placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<MasterImportDiff>>(`/master-import/runs/${id}/diffs`, { query: { ...f, limit: 200 } }),
  });

export function useUploadLegacyMaster() {
  const qc = useQueryClient();
  return useMutation<MasterImportRun, ApiError, { file: File; linkage: PmoLinkage }>({
    mutationFn: ({ file, linkage }) => { const fd = new FormData(); fd.append('file', file); for (const [k, v] of Object.entries(linkage)) fd.append(k, v); return api.post('/master-import/runs', { body: fd }); },
    onSuccess: (r) => { qc.setQueryData(['master-run', r.id], r); void qc.invalidateQueries({ queryKey: ['master-runs'] }); },
  });
}

/** Apply a previewed run (reason; the step-up dialog opens when the server asks). */
export function useApplyRun() {
  const qc = useQueryClient();
  // 0.15.73 (owner request 2026-11-25): create_sites creates the sites of the file that are not in Sham EPM first
  return useMutation<MasterImportRun & { outcome?: MasterImportOutcome }, ApiError, { run: MasterImportRun; mode: 'submit' | 'draft'; reason: string; historical_load?: { reason: string; approve_directly?: boolean; registers?: boolean; reapply?: boolean }; create_sites?: boolean }>({
    mutationFn: ({ run, mode, reason, historical_load, create_sites }) => api.post(`/master-import/runs/${run.id}/apply`,
      { version: run.version, body: { mode, reason, ...(historical_load ? { historical_load } : {}), ...(create_sites ? { create_sites: true } : {}) } }),
    onSuccess: (r) => { qc.setQueryData(['master-run', r.id], r); void qc.invalidateQueries({ queryKey: ['master-runs'] }); void qc.invalidateQueries({ queryKey: ['import-batches'] }); },
  });
}

export function useResolveDiff() {
  const qc = useQueryClient();
  return useMutation<MasterImportDiff, ApiError, { id: string; resolution: string; note?: string }>({
    mutationFn: ({ id, resolution, note }) => api.patch(`/master-import/diffs/${id}`, { body: { resolution, ...(note ? { note } : {}) } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['master-diffs'] }),
  });
}

/** The comparison report as XLSX (same filters as the screen). */
export const exportDiffs = (id: string, f: Partial<DiffFilters>) => downloadFile(`/master-import/runs/${id}/export`, Object.fromEntries(Object.entries(f).filter(([, v]) => !!v)));
export const downloadOriginal = (id: string) => downloadFile(`/master-import/runs/${id}/file`);

/** Q207: the template mapping screen. */
export const useTemplateMapping = () => useQuery({ queryKey: ['template-mapping'], retry: false, queryFn: () => api.get<TemplateMapping>('/template-mapping') });
export function useSaveMapping() {
  const qc = useQueryClient();
  return useMutation<TemplateMappingResult, ApiError, { changes: TemplateMappingChange[]; reason: string; dry_run: boolean }>({
    mutationFn: (body) => api.post('/template-mapping', { body }),
    onSuccess: (r) => { if (!r.dry_run) { void qc.invalidateQueries({ queryKey: ['template-mapping'] }); void qc.invalidateQueries({ queryKey: ['templates'] }); } },
  });
}

/** Q8 / Q10: the role and region aliases of the import. */
export const useImportAliases = (kind: ImportAliasInput['kind']) =>
  useQuery({ queryKey: ['import-aliases', kind], queryFn: () => api.get<{ items: ImportAlias[]; can_edit: boolean }>('/import-aliases', { query: { kind } }) });
export function useSaveAlias() {
  const qc = useQueryClient();
  return useMutation<ImportAlias, ApiError, ImportAliasInput>({
    mutationFn: (body) => api.put('/import-aliases', { body }),
    onSuccess: (_r, v) => void qc.invalidateQueries({ queryKey: ['import-aliases', v.kind] }),
  });
}

/** DI-3: the review queue of the data intake. Staging and deciding both refresh the queue and the alias lists (an accepted row is an alias). */
/** DI-8 (10210): the review queue, optionally filtered to one kind (the Data quality report links here per kind). */
export const useIntakeQueue = (status: 'pending' | 'accepted' | 'rejected' | 'conflict', kind?: string) =>
  useQuery({ queryKey: ['import-intake', status, kind ?? ''], retry: false, queryFn: () => api.get<IntakeQueue>('/import-intake', { query: { status, ...(kind ? { kind } : {}) } }) });
export function useStageIntake() {
  const qc = useQueryClient();
  return useMutation<IntakeStageResult, ApiError, IntakeStageInput>({
    mutationFn: (body) => api.post('/import-intake/stage', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['import-intake'] }),
  });
}
export function useDecideIntake() {
  const qc = useQueryClient();
  return useMutation<IntakeDecideResult, ApiError, IntakeDecideInput>({
    mutationFn: (body) => api.post('/import-intake/decide', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['import-intake'] }); void qc.invalidateQueries({ queryKey: ['import-aliases'] }); },
  });
}

/** 12621: set or correct the mandatory PMO linkage of a run. */
export function useSetRunLinkage() {
  const qc = useQueryClient();
  return useMutation<MasterImportRun, ApiError, { id: string; linkage: PmoLinkage }>({
    mutationFn: ({ id, linkage }) => api.patch(`/master-import/runs/${id}/linkage`, { body: linkage }),
    onSuccess: (r) => { qc.setQueryData(['master-run', r.id], r); void qc.invalidateQueries({ queryKey: ['master-runs'] }); },
  });
}
