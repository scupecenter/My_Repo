import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, API_BASE } from './client';

/** FT-03 (migration 4264): SAML 2.0 single sign-on. Admin config under /settings/integrations/saml, the public list under /auth/saml/providers. */
export interface SamlSp { entity_id: string; acs_url: string; enabled: boolean; version: number; updated_at?: string | null }
export interface SamlIdp {
  id: string; entity_id: string; label: string; sso_url: string; slo_url?: string | null; nameid_format: string;
  email_attribute: string; first_name_attribute: string; last_name_attribute: string; jit_provision: boolean; enforce_sso: boolean; enabled: boolean;
  version: number; cert_sha256?: string | null; linked_users?: number;
  /** The e-mail domains this provider may link existing accounts of (empty: no existing-account linking, only just-in-time accounts). Sent only when set or when it was set before. */
  allowed_domains?: string[];
}
export interface SamlOverview { items: SamlIdp[]; sp: SamlSp }
export interface SamlIdpInput {
  entity_id: string; label: string; sso_url: string; slo_url: string | null; certificate?: string; nameid_format: string; email_attribute: string;
  first_name_attribute: string; last_name_attribute: string; jit_provision: boolean; enforce_sso: boolean; enabled: boolean; reason: string; allowed_domains?: string[];
}
export interface SamlPublic { items: { id: string; label: string; entity_id: string }[]; enabled: boolean }

export const NAMEID_FORMATS = [
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
] as const;

/** The absolute URLs an IdP admin pastes into the IdP: the ACS the IdP posts to and the metadata document. */
export const samlUrls = () => {
  const base = API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`;
  return { acs: `${base}/auth/saml/acs`, metadata: `${base}/auth/saml/metadata` };
};
export const samlLoginUrl = (id: string) => `${API_BASE}/auth/saml/login/${id}`;

export const useSaml = () => useQuery({ queryKey: ['saml'], queryFn: () => api.get<SamlOverview>('/settings/integrations/saml') });
export const useSamlPublic = () => useQuery({ queryKey: ['saml-public'], staleTime: 60_000, retry: false, queryFn: () => api.get<SamlPublic>('/auth/saml/providers') });

export function useSetSamlSp() {
  const qc = useQueryClient();
  return useMutation<SamlSp, ApiError, { version: number; entity_id: string; acs_url: string; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/integrations/saml/sp', { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['saml'] }); void qc.invalidateQueries({ queryKey: ['saml-public'] }); },
  });
}
export function useSaveSamlIdp() {
  const qc = useQueryClient();
  return useMutation<SamlIdp, ApiError, { id: string | null; version: number; body: SamlIdpInput }>({
    mutationFn: ({ id, version, body }) => api.put(`/settings/integrations/saml/idps/${id ?? 'new'}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['saml'] }); void qc.invalidateQueries({ queryKey: ['saml-public'] }); },
  });
}
export function useDeleteSamlIdp() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/settings/integrations/saml/idps/${id}`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['saml'] }); void qc.invalidateQueries({ queryKey: ['saml-public'] }); },
  });
}

/** An admin allows (or takes back) the first SAML link of one existing account. Never linked by email alone. */
export function useAllowSamlLink() {
  return useMutation<{ user_id: string; saml_link_allowed: boolean }, ApiError, { user_id: string; allowed: boolean; reason: string }>({
    mutationFn: ({ user_id, ...body }) => api.put(`/settings/integrations/saml/users/${user_id}/link`, { body }),
  });
}
