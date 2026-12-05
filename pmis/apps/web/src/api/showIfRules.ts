import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { ShowIfRule } from '@/lib/showIf';

/** UX-4 (migration 4760): the display-only show-if rules of the Site Master columns (keyed by the column order, as a string) and of the site custom fields (keyed by code). */
export type ShowIfRules = { master: Record<string, ShowIfRule>; custom: Record<string, ShowIfRule> };

export const useShowIfRules = (enabled = true) =>
  useQuery({ queryKey: ['show-if-rules'], enabled, retry: false, staleTime: 60_000, queryFn: () => api.get<ShowIfRules>('/show-if') });

type Saved = { version: number; show_if?: ShowIfRule | null };
type Vars = { rule: ShowIfRule | null; reason: string; version?: number };

function useSettle() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: ['show-if-rules'] }); };
}

/** A Site Master column's rule (null clears it). System Admin or an all-regions delegate of `fields` edit; the server never reads the rule for validation, rights or export. */
export function useSetMasterShowIf() {
  const settle = useSettle();
  return useMutation<Saved, ApiError, Vars & { ord: number }>({
    mutationFn: ({ ord, version, rule, reason }) => api.put(`/show-if/master/${ord}`, { version, body: { rule, reason } }), onSettled: settle,
  });
}

/** A site custom field's rule (null clears it). */
export function useSetCustomShowIf() {
  const settle = useSettle();
  return useMutation<Saved, ApiError, Vars & { id: string }>({
    mutationFn: ({ id, version, rule, reason }) => api.put(`/show-if/custom/${id}`, { version, body: { rule, reason } }), onSettled: settle,
  });
}

/** The roles of the viewer, for a rule that names roles. */
export const roleCodesOf = (me: { assignments?: { role: { code: string } }[] } | undefined): string[] => (me?.assignments ?? []).map((x) => x.role.code);
