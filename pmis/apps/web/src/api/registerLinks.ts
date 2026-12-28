import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/**
 * Contract 0.15.586 (migration 0713): Settings > Register links. The catalogue is the D60 table `register_links`: every declared link, switched-off ones included.
 * (The links of one register for the record form come from `useRegisterLinks` in p4c.ts; this is the settings view.)
 */
export type RegisterLinkEntry = components['schemas']['RegisterLinkEntry'] & {
  link_type?: 'one_many' | 'many_one' | 'parent_child' | null;
  erp_entity?: string | null;
  erp_relation?: string | null;
  direction?: 'in' | 'out' | 'both';
  integrity_mode?: 'report' | 'refuse';
  resolve_external?: boolean;
};
export type RegisterLinkCatalogue = Omit<components['schemas']['RegisterLinkCatalogue'], 'links'> & { links: RegisterLinkEntry[] };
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
      void qc.invalidateQueries({ queryKey: ['integration', 'graph'] });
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

/** REL-18 (12900): unresolved reference values with exact-code candidates; suggestions only. */
export type LinkMappingQueueItem = {
  register_key: string; field_code: string; target_kind: string; link_type: string;
  value: string; rows: number;
  candidates: { register_key: string; entity_id: string; code: string }[];
};
export const fetchLinkMappingQueue = () =>
  api.get<{ queue: LinkMappingQueueItem[] }>('/settings/register-links/mapping-queue').then((r) => r.queue);
/** REL-18 (12900): re-run the orphan-free enforce switch; returns enforced/held counts. */
export const reenforceRegisterLinks = () =>
  api.post<{ enforced: number; held_report_mode: number }>('/settings/register-links/reenforce', { body: {} });

/** POST /settings/register-links/mapping-apply (REL-18, 12939). */
export const applyLinkMapping = (body: { register: string; field: string; value: string; target: string; reason: string }) =>
  api.post<{ applied: boolean; rows: number }>('/settings/register-links/mapping-apply', { body });
