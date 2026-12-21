import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/**
 * Settings > Security > Identity (migration 9633): the Microsoft 365 / Entra ID preset, multiple SAML
 * identity providers, admin-consent linking and the Identity page aggregate, over the one SSO stack.
 * Secrets are write-only and never returned.
 */
export interface M365Config {
  enabled: boolean; tenant_id: string; issuer_template: string;
  oidc_enabled: boolean; saml_enabled: boolean; scim_enabled: boolean; jit_provision: boolean; allowed_domains: string[];
}
export interface M365Sso { config: M365Config; version: number; updated_at: string | null; can_edit: boolean }

export interface SamlSp { entity_id: string; acs_url: string; enabled: boolean; version: number }
export interface SamlIdp {
  id: string; label: string; entity_id: string; sso_url: string; slo_url: string; cert_set: boolean;
  nameid_format: string; email_attribute: string; display_name_attribute: string; groups_attribute: string;
  group_sync_enabled: boolean; group_mapping: Array<{ idp_group: string; local_group: string }>;
  jit_provision: boolean; jit_require_allowed_domain: boolean; enforce_sso: boolean;
  allowed_domains: string[]; require_signed_assertions: boolean; clock_skew_seconds: number;
  metadata_url: string; metadata_xml_set: boolean; button_text_en: string; button_text_ar: string;
  enabled: boolean; version: number; linked_users: number; login_url: string;
}
export interface SamlOverview { items: SamlIdp[]; sp: SamlSp }
export interface SamlIdpInput {
  label: string; entity_id: string; sso_url: string; slo_url?: string; certificate?: string; clear_cert?: boolean;
  nameid_format: string; email_attribute: string; display_name_attribute: string; groups_attribute: string;
  group_sync_enabled?: boolean; group_mapping?: Array<{ idp_group: string; local_group: string }>;
  jit_provision: boolean; jit_require_allowed_domain?: boolean; enforce_sso: boolean;
  allowed_domains: string[]; enabled: boolean; require_signed_assertions?: boolean; clock_skew_seconds?: number;
  metadata_url?: string; metadata_xml?: string; import_from_metadata_url?: boolean;
  button_text_en?: string; button_text_ar?: string; reason: string;
}
export interface SsoLinkState {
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
export const useSetSamlSp = () => {
  const qc = useQueryClient();
  return useMutation<SamlSp, ApiError, { version: number; entity_id: string; acs_url: string; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/integrations/saml/sp', { version, body }),
    onSettled: () => rf(qc, 'saml-admin', 'sso-settings', 'identity'),
  });
};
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

export const useSsoLinkState = (userId: string) => useQuery({
  queryKey: ['sso-link', userId], enabled: !!userId,
  queryFn: () => api.get<SsoLinkState>(`/settings/sso/users/${userId}/link`),
});
export const useAllowSsoLink = () => {
  const qc = useQueryClient();
  return useMutation<SsoLinkState, ApiError, { user_id: string; provider: 'oidc' | 'saml' | 'ldap'; allow: boolean; reason: string }>({
    mutationFn: ({ user_id, ...body }) => api.put(`/settings/sso/users/${user_id}/link`, { body }),
    onSettled: () => rf(qc, 'sso-link'),
  });
};
