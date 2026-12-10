import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** GAP2-05: Settings > Security > Identity. One page for OIDC (see settings.ts), SAML, SCIM and the Microsoft 365 / Entra ID preset. */
export interface M365Config {
  enabled: boolean; tenant_id: string; issuer_template: string;
  oidc_enabled: boolean; saml_enabled: boolean; scim_enabled: boolean; jit_provision: boolean; allowed_domains: string[];
}
export interface M365Sso { config: M365Config; version: number; updated_at: string | null; can_edit: boolean }

export interface SamlSp { entity_id: string; acs_url: string; enabled: boolean; version: number; updated_at?: string | null }
export interface SamlIdp {
  id: string; entity_id: string; label: string; sso_url: string; slo_url: string | null; nameid_format: string;
  email_attribute: string; first_name_attribute: string; last_name_attribute: string; jit_provision: boolean; enforce_sso: boolean;
  allowed_domains: string[]; enabled: boolean; version: number; cert_sha256: string | null; linked_users: number;
}
export interface SamlOverview { items: SamlIdp[]; sp: SamlSp }
export interface SamlIdpInput {
  entity_id: string; label: string; sso_url: string; slo_url: string; certificate: string; nameid_format: string; email_attribute: string;
  first_name_attribute: string; last_name_attribute: string; jit_provision: boolean; enforce_sso: boolean; allowed_domains: string[]; enabled: boolean; reason: string;
}
export interface ExtSetting { kind: string; enabled: boolean; config: Record<string, unknown>; has_secret: boolean; version: number; updated_at: string | null }

const rf = (qc: ReturnType<typeof useQueryClient>, ...keys: string[]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));

export const useM365Sso = () => useQuery({ queryKey: ['m365-sso'], queryFn: () => api.get<M365Sso>('/settings/m365-sso'), staleTime: 60_000 });
export const useSetM365Sso = () => {
  const qc = useQueryClient();
  return useMutation<M365Sso, ApiError, { version: number; config: M365Config; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/m365-sso', { version, body }), onSettled: () => rf(qc, 'm365-sso'),
  });
};

export const useSaml = () => useQuery({ queryKey: ['saml-admin'], queryFn: () => api.get<SamlOverview>('/settings/integrations/saml') });
export const useSetSamlSp = () => {
  const qc = useQueryClient();
  return useMutation<SamlSp, ApiError, { version: number; entity_id: string; acs_url: string; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/integrations/saml/sp', { version, body }), onSettled: () => rf(qc, 'saml-admin'),
  });
};
export const useSaveSamlIdp = () => {
  const qc = useQueryClient();
  return useMutation<SamlIdp, ApiError, { id?: string; version: number } & SamlIdpInput>({
    mutationFn: ({ id, version, ...body }) => api.put(`/settings/integrations/saml/idps/${id ?? 'new'}`, { version, body }), onSettled: () => rf(qc, 'saml-admin'),
  });
};
export const useDeleteSamlIdp = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/settings/integrations/saml/idps/${id}`, { body: { reason } }), onSettled: () => rf(qc, 'saml-admin'),
  });
};

export const useExtSettings = () => useQuery({ queryKey: ['ext-settings'], queryFn: () => api.get<{ items: ExtSetting[] }>('/settings/integrations/external') });
export const useSaveExt = () => {
  const qc = useQueryClient();
  return useMutation<ExtSetting, ApiError, { kind: string; enabled: boolean; config: Record<string, unknown>; secret?: string; clear_secret: boolean; reason: string }>({
    mutationFn: ({ kind, ...body }) => api.put(`/settings/integrations/external/${kind}`, { body }), onSettled: () => rf(qc, 'ext-settings'),
  });
};
