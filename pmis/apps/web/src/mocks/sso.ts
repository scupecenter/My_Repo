/** 0.15.906 (N-065): SSO sign-in with OpenID Connect, in memory, off by default. The secret never leaves the "server":
 * the mock keeps only has_secret, exactly like the API. */
export const sso: { enabled: boolean; issuer_url: string; client_id: string; has_secret: boolean; scopes: string; button_en: string; button_ar: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, issuer_url: '', client_id: '', has_secret: false, scopes: 'openid profile email', button_en: '', button_ar: '', version: 1, updated_at: null, updated_by: null };
