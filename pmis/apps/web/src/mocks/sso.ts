/** SSO (migration 9632): single sign-on with Microsoft 365 / Entra ID, in memory, off by default. Secrets are write-only and never stored here. */
export const sso: {
  enabled: boolean; tenant_id: string; oidc_enabled: boolean; saml_enabled: boolean; jit_provision: boolean;
  allowed_domains: string[]; oidc_client_id: string; oidc_scopes: string; client_secret_set: boolean;
  saml_entity_id: string; saml_idp_sso_url: string; saml_idp_entity_id: string; saml_nameid_format: string; saml_idp_cert_set: boolean;
  saml_available: boolean; saml_idp_metadata_url: string; saml_idp_metadata_xml_set: boolean; saml_acs_url: string;
  saml_require_signed_assertions: boolean; saml_clock_skew_seconds: number; saml_email_attribute: string;
  saml_display_name_attribute: string; saml_groups_attribute: string; saml_group_sync_enabled: boolean;
  saml_group_mapping: Array<{ idp_group: string; local_group: string }>; saml_jit_enabled: boolean;
  saml_jit_require_allowed_domain: boolean; saml_button_text_en: string; saml_button_text_ar: string;
  ldap_enabled: boolean; ldap_url: string; ldap_start_tls: boolean; ldap_bind_dn: string; ldap_bind_password_set: boolean;
  ldap_base_dn: string; ldap_user_filter: string; ldap_username_attribute: string; ldap_email_attribute: string;
  ldap_display_name_attribute: string; ldap_group_base_dn: string; ldap_group_filter: string;
  ldap_timeout_ms: number; ldap_tls_reject_unauthorized: boolean;
  ldap_bind_mode: 'search' | 'direct'; ldap_direct_bind_dn: string;
  ldap_group_sync_enabled: boolean; ldap_group_name_attribute: string;
  version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
} = {
  enabled: false, tenant_id: '', oidc_enabled: false, saml_enabled: false, jit_provision: false,
  allowed_domains: [], oidc_client_id: '', oidc_scopes: 'openid profile email offline_access', client_secret_set: false,
  saml_entity_id: '', saml_idp_sso_url: '', saml_idp_entity_id: '',
  saml_nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', saml_idp_cert_set: false,
  saml_available: true, saml_idp_metadata_url: '', saml_idp_metadata_xml_set: false, saml_acs_url: '',
  saml_require_signed_assertions: true, saml_clock_skew_seconds: 300, saml_email_attribute: 'email',
  saml_display_name_attribute: 'displayName', saml_groups_attribute: 'groups', saml_group_sync_enabled: false,
  saml_group_mapping: [], saml_jit_enabled: false, saml_jit_require_allowed_domain: true,
  saml_button_text_en: 'Sign in with SAML', saml_button_text_ar: 'تسجيل الدخول عبر SAML',
  ldap_enabled: false, ldap_url: '', ldap_start_tls: true, ldap_bind_dn: '', ldap_bind_password_set: false,
  ldap_base_dn: '', ldap_user_filter: '(sAMAccountName={username})', ldap_username_attribute: 'sAMAccountName',
  ldap_email_attribute: 'mail', ldap_display_name_attribute: 'displayName', ldap_group_base_dn: '',
  ldap_group_filter: '(member={dn})', ldap_timeout_ms: 5000, ldap_tls_reject_unauthorized: true,
  ldap_bind_mode: 'search', ldap_direct_bind_dn: '', ldap_group_sync_enabled: false, ldap_group_name_attribute: 'cn',
  version: 1, updated_at: null, updated_by: null,
};

/** RADIUS/TACACS+ AAA (package 57), in memory, off by default. The shared secret is write-only and never stored here. */
export const aaa: Record<'radius' | 'tacacs', {
  enabled: boolean; host: string; port: number; allowlist: string[]; has_secret: boolean;
}> = {
  radius: { enabled: false, host: '', port: 1812, allowlist: [], has_secret: false },
  tacacs: { enabled: false, host: '', port: 49, allowlist: [], has_secret: false },
};
