import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/**
 * Settings > Security > Identity (migration 9633): the Microsoft 365 / Entra ID preset, multiple SAML
 * identity providers, admin-consent linking and the Identity page aggregate, over the one SSO stack.
 * Secrets are write-only and never returned.
 */
interface M365Config {
  enabled: boolean; tenant_id: string; issuer_template: string;
  oidc_enabled: boolean; saml_enabled: boolean; scim_enabled: boolean; jit_provision: boolean; allowed_domains: string[];
}
interface M365Sso { config: M365Config; version: number; updated_at: string | null; can_edit: boolean }

interface SamlSp { entity_id: string; acs_url: string; enabled: boolean; version: number }
interface SamlIdp {
  id: string; label: string; label_ar: string; sort_order: number; entity_id: string; sso_url: string; slo_url: string; cert_set: boolean; cert_fingerprint: string; cert_expires_at: string | null;
  nameid_format: string; email_attribute: string; display_name_attribute: string; first_name_attribute: string; last_name_attribute: string; groups_attribute: string;
  group_sync_enabled: boolean; group_mapping: Array<{ idp_group: string; local_group: string }>;
  jit_provision: boolean; jit_require_allowed_domain: boolean; enforce_sso: boolean;
  allowed_domains: string[]; require_signed_assertions: boolean; clock_skew_seconds: number;
  metadata_url: string; metadata_xml_set: boolean; button_text_en: string; button_text_ar: string;
  enabled: boolean; version: number; linked_users: number; login_url: string;
}
interface SamlOverview { items: SamlIdp[]; sp: SamlSp }
interface SamlIdpInput {
  label: string; label_ar?: string; sort_order?: number; entity_id: string; sso_url: string; slo_url?: string; certificate?: string; clear_cert?: boolean;
  nameid_format: string; email_attribute: string; display_name_attribute: string; first_name_attribute?: string; last_name_attribute?: string; groups_attribute: string;
  group_sync_enabled?: boolean; group_mapping?: Array<{ idp_group: string; local_group: string }>;
  jit_provision: boolean; jit_require_allowed_domain?: boolean; enforce_sso: boolean;
  allowed_domains: string[]; enabled: boolean; require_signed_assertions?: boolean; clock_skew_seconds?: number;
  metadata_url?: string; metadata_xml?: string; import_from_metadata_url?: boolean;
  button_text_en?: string; button_text_ar?: string; reason: string;
}
interface SsoLinkState {
  user_id: string; email: string; oidc_link_allowed: boolean; saml_link_allowed: boolean; ldap_link_allowed: boolean;
  linked: Array<{ provider: string; saml_idp_id: string | null; external_id: string }>;
}

const rf = (qc: ReturnType<typeof useQueryClient>, ...keys: string[]) =>
  Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));

export const useM365Sso = () => useQuery({ queryKey: ['m365-sso'], queryFn: () => api.get<M365Sso>('/settings/m365-sso') });
export const useSetM365Sso = () => {
  const qc = useQueryClient();
  return useMutation<M365Sso, ApiError, { version: number; config: M365Config; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/m365-sso', { version, body }),
    onSettled: () => rf(qc, 'm365-sso', 'sso-settings', 'sso-public', 'identity'),
  });
};

export const useIdentity = () => useQuery({
  queryKey: ['identity'],
  queryFn: () => api.get<{ preset: M365Sso; saml: SamlOverview; scim: { enabled: boolean; has_token: boolean; endpoint: string } }>('/settings/sso/identity'),
});

export const useSaml = () => useQuery({ queryKey: ['saml-admin'], queryFn: () => api.get<SamlOverview>('/settings/integrations/saml') });
export const useSaveSamlIdp = () => {
  const qc = useQueryClient();
  return useMutation<SamlIdp, ApiError, { id?: string; version: number } & SamlIdpInput>({
    mutationFn: ({ id, version, ...body }) => api.put(`/settings/integrations/saml/idps/${id ?? 'new'}`, { version, body }),
    onSettled: () => rf(qc, 'saml-admin', 'sso-public', 'identity'),
  });
};
export const useDeleteSamlIdp = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; version: number; reason: string }>({
    mutationFn: ({ id, version, reason }) => api.del(`/settings/integrations/saml/idps/${id}`, { version, body: { reason } }),
    onSettled: () => rf(qc, 'saml-admin', 'sso-public', 'identity'),
  });
};


/** Test connection per SAML IdP (9634): saved data, disabled included, before activation. */
export interface SamlIdpTestResult {
  provider: string; idp_id: string; label: string; ok: boolean; detail: string;
  code?: string; cert_fingerprint?: string; cert_expires_at?: string; checked_at: string;
}
export const useTestSamlIdp = () => useMutation<SamlIdpTestResult, ApiError, { id: string }>({
  mutationFn: ({ id }) => api.post(`/settings/integrations/saml/idps/${id}/test-connection`, { body: {} }),
});

/** Admin-consent linking (9633/9634): grant or withdraw the one-time allowance from the screen. */
export const useSsoLinkState = (userId: string | null) => useQuery({
  queryKey: ['sso-link-state', userId], enabled: !!userId,
  queryFn: () => api.get<SsoLinkState>(`/settings/sso/users/${userId}/link`),
});
export const useSetSsoLink = () => {
  const qc = useQueryClient();
  return useMutation<SsoLinkState, ApiError,
    { userId: string; provider: 'oidc' | 'saml' | 'ldap'; allow: boolean; reason: string }>({
    mutationFn: ({ userId, ...body }) => api.put(`/settings/sso/users/${userId}/link`, { body }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: ['sso-link-state', v.userId] }),
  });
};
