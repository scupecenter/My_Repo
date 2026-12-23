import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Security completion (99985): secret registry, mail bounce, build guard. */
export interface SecretItem {
  key: string;
  has_secret: boolean;
  module_key: string;
  can_rotate: boolean;
  label_en: string;
  label_ar: string;
  rotation: 'rewrap' | 'generate' | 'replace';
  replace_screen: string | null;
  key_id?: string | null;
  rotated_at?: string | null;
}
export interface BounceCfg {
  enabled: boolean;
  provider: string;
  suppress_hard_bounce: boolean;
  suppress_complaint: boolean;
  suppress_dropped: boolean;
  soft_bounce_threshold: number;
  soft_window_days: number;
  notify_admins: boolean;
  exempt_mandatory: boolean;
  suppression_days: number;
  rate_limit_per_minute: number;
}
export interface Suppression {
  address: string;
  reason: string;
  provider: string;
  detail: string;
  active: boolean;
  hits: number;
  first_at: string;
  last_at: string;
  expires_at: string | null;
}
export interface BuildAttempt {
  door: string;
  platform: string | null;
  outcome: string;
  reason_code: string;
  created_at: string;
}

export const useSecrets = () =>
  useQuery({ queryKey: ['secrets'], queryFn: () => api.get<{ items: SecretItem[] }>('/settings/secrets') });

export function useRotateSecret() {
  const qc = useQueryClient();
  return useMutation<{ key: string; rotated: boolean; signing_secret_once?: string }, ApiError, { key: string; reason: string }>({
    mutationFn: ({ key, reason }) => api.post<{ key: string; rotated: boolean; signing_secret_once?: string }>(`/settings/secrets/${encodeURIComponent(key)}/rotate`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['secrets'] }),
  });
}

export const useMailBounce = () =>
  useQuery({
    queryKey: ['mailBounce'],
    queryFn: () => api.get<{ items: Suppression[]; cfg: BounceCfg; has_secret: boolean }>('/settings/mail-bounce'),
  });

export function useSaveMailBounce() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, BounceCfg & { reason: string }>({
    mutationFn: (body) => api.put<unknown>('/settings/mail-bounce', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailBounce'] }),
  });
}

export function useSetSuppression() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { address: string; active: boolean; reason: string }>({
    mutationFn: (body) => api.post<unknown>('/settings/mail-bounce/suppressions', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailBounce'] }),
  });
}

export interface BuildGuardCfg {
  dispatch_per_hour: number;
  exchange_per_15min: number;
  release_per_hour: number;
  token_ttl_minutes: number;
  server_url_allowlist: string[];
  build_repository: string;
  pat_expires_at: string | null;
}
export interface PatVerdict {
  verified: boolean;
  repository: string;
  token_kind: string;
  scope: string;
  server_url_allowlist: string[];
  pat_expires_at: string | null;
  recipe: string[];
}

export const useBuildGuard = () =>
  useQuery({
    queryKey: ['buildGuard'],
    queryFn: () => api.get<{ items: BuildAttempt[]; cfg: BuildGuardCfg }>('/settings/build-guard'),
  });

export function useSaveBuildGuard() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, BuildGuardCfg & { reason: string }>({
    mutationFn: (body) => api.put<unknown>('/settings/build-guard', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['buildGuard'] }),
  });
}

/** Prove the stored token is a fine-grained PAT, Actions-only, one repo. */
export function useVerifyBuildToken() {
  const qc = useQueryClient();
  return useMutation<PatVerdict, ApiError, { reason: string }>({
    mutationFn: (body) => api.post<PatVerdict>('/settings/build-guard/verify-token', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['buildGuard'] }),
  });
}
