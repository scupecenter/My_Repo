import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

interface TrustKey { purpose: string; kid: string; key_version?: number; status: string; provider?: string; created_at?: string; expires_at?: string | null; verify_until?: string | null }
interface TrustStatus {
  keys: TrustKey[];
  rotation_alerts: { purpose: string; kid: string; days_left: number; alert_at: number }[];
  key_rotation: { alert_days: number[]; overlap_days: number; freeze_new_on_expiry: boolean };
  key_provider: { imposed: boolean; by_purpose: Record<string, { provider: string; key_id?: string; endpoint?: string; key_version?: number }> };
  verifiable_credential: { external_consumer_enabled: boolean; issuer_did: string; status_path: string };
  oauth_service: { enabled: boolean; token_ttl_seconds: number; default_quota_per_minute: number };
  activation_secrets?: { key_provider: boolean; verifiable_credential: boolean; excel_signing?: boolean; vendor_keys?: boolean; seal_vault?: boolean };
  seal_vault?: { configured: boolean; unlocked: boolean; fingerprint: string | null; file_key_source: string; unlock_mode?: 'host_key' | 'kms' | 'passphrase'; locked_warning?: string | null };
  kek_provider?: { enabled: boolean; provider: string; path: string; name: string; key_id: string; kek_version: number; endpoint: string; token_path: string };
  kek_status?: { provider: string; key_id: string; kek_version: number; present: boolean; mode_ok: boolean; versions: number[]; detail: string };
  secret_envelopes?: Record<string, { kind: string; provider: string; key_id: string | null; kek_version: number | null } | null>;
  kms_restart_readiness?: { configured: boolean; unlock_mode: string; unlocked_in_this_process: boolean; auto_unlock_material_present: boolean; blockers: string[] };
}

export const useTrustStatus = () =>
  useQuery({ queryKey: ['trust', 'status'], queryFn: () => api.get<TrustStatus>('/trust/status') });

function useTrustMutation<T>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: T) => api.post<unknown>(path, { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trust', 'status'] }),
  });
}

export const useSaveTrustSettings = () => useTrustMutation<Record<string, unknown>>('/trust/settings');
export const useRegisterTrustKey = () => useTrustMutation<{ purpose: string; kid: string; provider: string; expires_at: string | null }>('/trust/keys');
export const useRotateTrustKey = () => useTrustMutation<{ purpose: string; kid: string; provider?: string; key_id?: string; endpoint?: string; expires_at: string | null; reason: string }>('/trust/keys/rotate');
export const useRevokeTrustKey = () => useTrustMutation<{ purpose: string; kid: string; reason: string; compromised: boolean; verify_days: number }>('/trust/keys/revoke');
export const useCreateOAuthClient = () => useTrustMutation<{ name: string; scopes: string[]; quota_per_minute?: number }>('/trust/oauth/clients');
export const useRevokeDevice = () => useTrustMutation<{ device_id: string; reason: string }>('/trust/devices/revoke');
export const useTestKeyProvider = () => useTrustMutation<{ purpose: string; provider?: string; key_id?: string; endpoint?: string; key_version?: number; key_provider_secret?: string }>('/trust/key-provider/test');
export const useWipeTrustSecret = () => useTrustMutation<{ kind: string; reason: string }>('/trust/secrets/wipe');
export const useIssueVc = () => useTrustMutation<{ family: string; ref: string; code: string }>('/trust/vc/issue');
export const useTestVc = () => useTrustMutation<{ issuer_did?: string; vc_signing_key_pem?: string }>('/trust/vc/test');
export const useRevokeOAuthClient = () => useTrustMutation<{ client_id: string; reason: string }>('/trust/oauth/clients/revoke');
export const useTestOAuth = () => useTrustMutation<{ token_ttl_seconds?: number; default_quota_per_minute?: number }>('/trust/oauth/test');
export const useSetupSealVault = () => useTrustMutation<{ passphrase: string; reason: string; unlock_mode?: 'host_key' | 'kms' | 'passphrase' }>('/trust/seal/setup');
export const useUnlockSealVault = () => useTrustMutation<{ passphrase: string }>('/trust/seal/unlock');
export const useLockSealVault = () => useTrustMutation<Record<string, never>>('/trust/seal/lock');
export const useRewrapTrustSecrets = () => useTrustMutation<{ reason: string }>('/trust/seal/rewrap');
