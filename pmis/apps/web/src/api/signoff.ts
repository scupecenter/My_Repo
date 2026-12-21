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
  id: string; event: 'sign' | 'revoke' | 'void' | 'supersede' | 'expire'; level: 1 | 2; revokes_id: string | null;
  assurance?: number; frozen_sha256?: string | null; target_id?: string | null; policy_source?: string | null; state?: string;
  signer_name: string; signer_employee_id: string | null; reason: string | null; expires_at?: string | null;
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

/** Trust core (12312): lifecycle without erasure, independent verification, scoped policy, evidence, key purposes. */
interface TrustPolicyView {
  policy: Record<string, unknown>;
  activation?: Record<string, unknown> | null;
  events: { event_type: string; notification_kind: string; mandatory: boolean }[];
  key_purposes: Record<string, unknown>[];
  exceptions?: Record<string, unknown>[];
}
interface TrustEvidenceView { entries: Record<string, unknown>[]; chain: Record<string, unknown> }
export const useLifecycleSignoff = (kind: SignoffDocKind, ref: string) => {
  const qc = useQueryClient();
  return useMutation<Signoff, ApiError, { signoff_id: string; event: 'void' | 'supersede' | 'expire'; reason: string }>({
    mutationFn: (body) => api.post('/documents/signoffs/lifecycle', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['signoffs', kind, ref] }); },
  });
};
export interface SignoffVerification { valid: boolean; digitally_signed: boolean; state: string; assurance: number; frozen_sha256: string | null; reason: string }
export const verifySignoff = (id: string) => api.get<SignoffVerification>(`/documents/signoffs/${id}/verify`);
export const useTrustPolicy = (q: Record<string, string> = {}) =>
  useQuery({ queryKey: ['trust-policy', q], retry: false, queryFn: () => api.get<TrustPolicyView>('/settings/trust-policy', { query: q }) });
export const useTrustEvidence = (kind: SignoffDocKind, ref: string | undefined, on: boolean) =>
  useQuery({ queryKey: ['trust-evidence', kind, ref], enabled: on && !!ref, retry: false, queryFn: () => api.get<TrustEvidenceView>('/documents/trust/evidence', { query: { kind, ref } }) });
export const useKeyPurposes = () => useQuery({ queryKey: ['trust-key-purposes'], retry: false, queryFn: () => api.get<{ key_purposes: Record<string, unknown>[] }>('/documents/trust/key-purposes') });

/** Trust policy editing from the admin screen (activation-only): save policy, grant exception, set key-purpose status. */
export const useSaveTrustPolicy = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<unknown>('/settings/trust-policy', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-policy'] }),
  });
};
export const useGrantTrustException = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<unknown>('/settings/trust-policy/exceptions', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-policy'] }),
  });
};
export const useSetKeyPurposeStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { purpose: string; status: string; reason: string }) =>
      api.post<unknown>('/documents/trust/key-purposes/status', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-key-purposes'] }),
  });
};

export const useSaveTrustActivation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<unknown>('/settings/trust-activation', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-policy'] }),
  });
};
export const useTestTrustActivation = () => useMutation({
  mutationFn: () => api.post<unknown>('/settings/trust-activation/test', { body: {} }),
});
export const useAnchorTrustChain = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string; force?: boolean }) => api.post<unknown>('/settings/trust-activation/anchor', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-policy'] }),
  });
};
export const useWipeTrustActivation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) => api.post<unknown>('/settings/trust-activation/wipe', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust-policy'] }),
  });
};
