import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, viewFile, type ApiError } from './client';

/** ENG-15 (migration 1453, contract 0.15.1453): electronic sign-off of a document, with a stamp on a copy. A draft: the switch is off by default. */
export type SignoffCorner = 'bottom_right' | 'bottom_left';
export type SignoffPage = 'first' | 'last';
export type SignoffDocKind = 'file' | 'generated';
export interface SignoffPublic { enabled: boolean; steps: 1 | 2 }
export interface SignoffSetting extends SignoffPublic {
  corner: SignoffCorner; page: SignoffPage; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null;
}
export interface Signoff {
  id: string; event: 'sign' | 'revoke'; level: 1 | 2; revokes_id: string | null;
  signer_name: string; signer_employee_id: string | null; reason: string | null;
  copy_kind: 'stamped' | 'certificate' | null; created_at: string;
}
export interface SignoffListItem extends Signoff { revoked: boolean; may_revoke: boolean }
export type SignoffList = { enabled: false } | { enabled: true; steps: number; can_sign: boolean; current?: boolean; next_level: 1 | 2 | null; signoffs: SignoffListItem[] };

/** The switch, for any signed-in user. While it is off (or not loaded) the screens show nothing. */
export const useSignoffSwitch = () => useQuery({ queryKey: ['signoff-settings'], retry: false, staleTime: 60_000, queryFn: () => api.get<SignoffPublic>('/signoff-settings') });

/** The sign-off rows of one document. `on` gates the fetch (the panel is mounted only where a document shows). */
export const useSignoffList = (kind: SignoffDocKind, ref: string | undefined, on: boolean) =>
  useQuery({ queryKey: ['signoffs', kind, ref], enabled: on && !!ref, retry: false, queryFn: () => api.get<SignoffList>('/documents/signoffs', { query: { kind, ref } }) });

export const useSignDocument = (kind: SignoffDocKind, ref: string) => {
  const qc = useQueryClient();
  return useMutation<Signoff, ApiError, { level: 1 | 2 }>({
    mutationFn: (body) => api.post('/documents/signoffs', { body: { doc_kind: kind, doc_ref: ref, ...body } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['signoffs', kind, ref] }); },
  });
};

export const useRevokeSignoff = (kind: SignoffDocKind, ref: string) => {
  const qc = useQueryClient();
  return useMutation<Signoff, ApiError, { signoff_id: string; reason: string }>({
    mutationFn: (body) => api.post('/documents/signoffs/revocations', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['signoffs', kind, ref] }); },
  });
};

/** The stamped copy or the certificate (always a PDF; safe to show in a tab). */
export const viewSignoffCopy = (id: string) => viewFile(`/documents/signoffs/${id}/copy`, 'application/pdf');

export const useSignoffSetting = () => useQuery({ queryKey: ['signoff-setting'], retry: false, queryFn: () => api.get<SignoffSetting>('/settings/document-signoff') });
export const useSetSignoffSetting = () => {
  const qc = useQueryClient();
  return useMutation<SignoffSetting, ApiError, { version: number; reason: string; enabled: boolean; steps: 1 | 2; corner: SignoffCorner; page: SignoffPage }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/document-signoff', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['signoff-setting'] }); void qc.invalidateQueries({ queryKey: ['signoff-settings'] }); },
  });
};
