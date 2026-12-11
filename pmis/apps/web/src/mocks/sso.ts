/** SSO (migration 9632): single sign-on with Microsoft 365 / Entra ID, in memory, off by default. Secrets are write-only and never stored here. */
export const sso: {
  enabled: boolean; tenant_id: string; oidc_enabled: boolean; saml_enabled: boolean; jit_provision: boolean;
  allowed_domains: string[]; oidc_client_id: string; oidc_scopes: string; client_secret_set: boolean;
  saml_entity_id: string; saml_idp_sso_url: string; saml_idp_entity_id: string; saml_nameid_format: string; saml_idp_cert_set: boolean;
  version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
} = {
  enabled: false, tenant_id: '', oidc_enabled: false, saml_enabled: false, jit_provision: false,
  allowed_domains: [], oidc_client_id: '', oidc_scopes: 'openid profile email offline_access', client_secret_set: false,
  saml_entity_id: '', saml_idp_sso_url: '', saml_idp_entity_id: '',
  saml_nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', saml_idp_cert_set: false,
  version: 1, updated_at: null, updated_by: null,
};
