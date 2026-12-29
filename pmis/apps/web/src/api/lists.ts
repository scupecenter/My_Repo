import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { LegacyConversionInput, LegacyConversionProposal, ListCatalogue, ListCatalogueInput, ListCataloguePatch, ListValueInput, ListValuePatch, ListValueRedirectResult, RegisterRecord } from './types';

/** Contract 0.12.5 (Q104): the list catalogue. Anyone signed in reads it; the System Admin or a delegate of fields edit writes it. */
export const useListCatalogues = (includeInactive = true) =>
  useQuery({ queryKey: ['list-catalogues', includeInactive], queryFn: () => api.get<{ items: ListCatalogue[] }>('/list-catalogues', { query: { include_inactive: includeInactive } }).then((r) => r.items) });

/** One catalogue with its values (0.15.849, B-025: the fixed-code lists SiteStatus and AbsenceKind that replaced hardcoded rows). */
export const useListCatalogue = (code: string) =>
  useQuery({ queryKey: ['list-catalogues', 'one', code], queryFn: () => api.get<ListCatalogue>(`/list-catalogues/${code}`) });

/** The active values of a fixed-code list as bare codes, ordered; the fallback stands until the catalogue loads. */
export function useFixedListCodes(code: string, fallback: readonly string[]): string[] {
  const q = useListCatalogue(code);
  const values = q.data?.values?.filter((v) => v.is_active).map((v) => v.code) ?? [];
  return values.length ? values : [...fallback];
}

function useListWrite<V>(fn: (v: V) => Promise<ListCatalogue>) {
  const qc = useQueryClient();
  return useMutation<ListCatalogue, ApiError, V>({
    mutationFn: fn,
    // the forms read the list values through GET /registers
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['list-catalogues'] }); void qc.invalidateQueries({ queryKey: ['register-defs'] }); },
  });
}
export const useCreateList = () => useListWrite<ListCatalogueInput>((body) => api.post('/list-catalogues', { body }));
export const useUpdateList = () => useListWrite<{ code: string; version: number; body: ListCataloguePatch }>(({ code, version, body }) => api.patch(`/list-catalogues/${code}`, { version, body }));
export const useAddListValue = () => useListWrite<{ code: string; body: ListValueInput }>(({ code, body }) => api.post(`/list-catalogues/${code}/values`, { body }));
export const useUpdateListValue = () =>
  useListWrite<{ code: string; id: string; version: number; body: ListValuePatch }>(({ code, id, version, body }) => api.patch(`/list-catalogues/${code}/values/${id}`, { version, body }));

/** F17: a hard delete of a value that is not used (the server refuses a value in use or the default; the reason is a query parameter). */
export const useDeleteListValue = () =>
  useListWrite<{ code: string; id: string; reason: string }>(({ code, id, reason }) => api.del(`/list-catalogues/${code}/values/${id}`, { query: { reason } }));

/** C9: retire a value and send its open records to another value. `apply` false is a preview that writes nothing; the lists refresh after the real step. */
export const useRedirectListValue = () => {
  const qc = useQueryClient();
  return useMutation<ListValueRedirectResult, ApiError, { code: string; id: string; version: number; to: string; reason: string; apply: boolean }>({
    mutationFn: ({ code, id, version, to, reason, apply }) => api.post<ListValueRedirectResult>(`/list-catalogues/${code}/values/${id}/redirect`, { version, body: { to, reason, apply } }),
    onSuccess: (r) => {
      if (r.applied) { void qc.invalidateQueries({ queryKey: ['list-catalogues'] }); void qc.invalidateQueries({ queryKey: ['register-defs'] }); void qc.invalidateQueries({ queryKey: ['register-records'] }); }
    },
  });
};

/** F17 follow-up: the values of one list from the approved TPL-LISTVALUES file. Every row applies or none does (the server answers 422 with the rows). */
export const useImportListValues = () => {
  const qc = useQueryClient();
  return useMutation<ListCatalogue & { imported?: number; created?: number; updated?: number; unchanged?: number }, ApiError, { code: string; file: File; reason: string }>({
    mutationFn: ({ code, file, reason }) => {
      const body = new FormData();
      body.append('file', file);
      body.append('reason', reason);
      return api.post(`/list-catalogues/${code}/values/import`, { body });
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['list-catalogues'] }); void qc.invalidateQueries({ queryKey: ['register-defs'] }); },
  });
};

/** Q111: the proposal from the old free text of a meeting (nothing is saved) and the reviewed conversion (once per meeting). */
export const useLegacyProposal = (key: string, id: string | null, enabled: boolean) =>
  useQuery({ queryKey: ['legacy-conversion', key, id], enabled: enabled && !!id, queryFn: () => api.get<LegacyConversionProposal>(`/registers/${key}/records/${id}/legacy-conversion`) });
export const useApplyLegacy = (key: string) => {
  const qc = useQueryClient();
  return useMutation<RegisterRecord, ApiError, { record: RegisterRecord; body: LegacyConversionInput }>({
    mutationFn: ({ record, body }) => api.post(`/registers/${key}/records/${record.id}/legacy-conversion`, { version: record.version, body }),
    onSuccess: (r) => qc.setQueryData(['register-record', key, r.id], r),
    onSettled: (_r, _e, v) => {
      void qc.invalidateQueries({ queryKey: ['register-record', key, v.record.id] });
      void qc.invalidateQueries({ queryKey: ['legacy-conversion', key, v.record.id] });
      void qc.invalidateQueries({ queryKey: ['register-records', key] });
    },
  });
};
