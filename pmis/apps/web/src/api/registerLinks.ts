import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/**
 * Contract 0.15.586 (migration 0713): Settings > Register links. The catalogue is the D60 table `register_links`: every declared link, switched-off ones included.
 * (The links of one register for the record form come from `useRegisterLinks` in p4c.ts; this is the settings view.)
 */
export type RegisterLinkEntry = components['schemas']['RegisterLinkEntry'];
export type RegisterLinkCatalogue = components['schemas']['RegisterLinkCatalogue'];
const K = ['register-link-catalogue'] as const;

export const useRegisterLinkCatalogue = () => useQuery({ queryKey: K, staleTime: 60_000, queryFn: () => api.get<RegisterLinkCatalogue>('/settings/register-links') });

/** GET /settings/register-links/check (0.15.4081): the existing records under Enforce, counts only. Run on demand. */
export type RegisterLinkCheck = { register: string; field: string; target_register: string; rows_with_value: number; orphan_rows: number; other_site_rows: number };
export const checkRegisterLink = (register: string, field: string) => api.get<RegisterLinkCheck>('/settings/register-links/check', { query: { register, field } });

export function useSaveRegisterLinkCatalogue() {
  const qc = useQueryClient();
  return useMutation<RegisterLinkCatalogue, ApiError, { version?: number; links: RegisterLinkEntry[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/register-links', { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: K });
      void qc.invalidateQueries({ queryKey: ['register-links'] });
      void qc.invalidateQueries({ queryKey: ['link-options'] });
    },
  });
}

/** Contract 0.15.8020 (L1): the auto-fill rules of the register links (setting registers.link_derive). Read by every signed-in user, written by the settings admin. */
export type LinkDeriveRule = { register_key: string; field: string; from_field: string; to_field: string; enabled?: boolean };
type LinkDeriveRules = { version: number; rules: LinkDeriveRule[]; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null };
const KD = ['link-derive-rules'] as const;
export const useLinkDeriveRules = () => useQuery({ queryKey: KD, staleTime: 60_000, queryFn: () => api.get<LinkDeriveRules>('/settings/register-link-derive') });
export function useSaveLinkDeriveRules() {
  const qc = useQueryClient();
  return useMutation<LinkDeriveRules, ApiError, { version: number; body: { rules: LinkDeriveRule[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/register-link-derive', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KD }),
  });
}
/** GET /registers/{key}/link-derive/{field}?entity_id=: the values the form may copy from the picked record into empty fields. */
export const fetchLinkDerive = (key: string, field: string, entityId: string) =>
  api.get<{ fills: { to_field: string; value: string }[] }>(`/registers/${key}/link-derive/${field}`, { query: { entity_id: entityId } }).then((r) => r.fills);
/** Contract 0.15.1662 (migration 1662): physical re-pointing of the links to a merged duplicate. Preview first; apply needs the previewed count; every change is logged and can be restored. */
export type LinkRepointPreview = { duplicate: string; register: string; survivor: string | null; ok: boolean; code: string | null; count: number; items: { register: string; entity_id: string; record_id: string; field: string }[] };
export type LinkRepointResult = { batch_id: string; duplicate: string; survivor: string; changed: number };
export type LinkRepointLog = { batches: { batch_id: string; done_at: string; done_by?: string | null; register: string; duplicate: string; survivor: string; changed: number; restored: number; reason: string }[] };
const RK = ['link-repoint-log'] as const;

export const useLinkRepointLog = () => useQuery({ queryKey: RK, staleTime: 30_000, queryFn: () => api.get<LinkRepointLog>('/settings/register-links/repoint/log') });
export const previewLinkRepoint = (register: string, duplicate: string) => api.get<LinkRepointPreview>(`/settings/register-links/repoint/preview?register=${encodeURIComponent(register)}&duplicate=${encodeURIComponent(duplicate)}`);

export function useApplyLinkRepoint() {
  const qc = useQueryClient();
  return useMutation<LinkRepointResult, ApiError, { register: string; duplicate: string; expected: number; reason: string }>({
    mutationFn: (body) => api.post('/settings/register-links/repoint/apply', { idempotencyKey: crypto.randomUUID(), body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: RK }); void qc.invalidateQueries({ queryKey: ['register-links'] }); },
  });
}
export function useRestoreLinkRepoint() {
  const qc = useQueryClient();
  return useMutation<{ batch_id: string; restored: number; skipped: number }, ApiError, { batch_id: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/register-links/repoint/restore', { idempotencyKey: crypto.randomUUID(), body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: RK }); void qc.invalidateQueries({ queryKey: ['register-links'] }); },
  });
}
