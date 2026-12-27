/**
 * Mobile SSO/AAA status (packages 10/57): read-only ar/en status on central
 * catalogue tab 3. OFF by default; secrets never reach the phone.
 */
export interface SsoMobileState { key: string; catalogId: string; tab: 3; labelAr: string; labelEn: string; enabled: boolean }
export const SSO_MOBILE_DEFAULTS: SsoMobileState[] = [
  { key: 'sso', catalogId: 'sso', tab: 3, labelAr: 'الدخول الموحد', labelEn: 'SSO (OIDC / SAML / LDAP / Entra / Passkeys)', enabled: false },
  { key: 'radius', catalogId: 'radius', tab: 3, labelAr: 'راديوس', labelEn: 'RADIUS', enabled: false },
  { key: 'tacacs', catalogId: 'tacacs', tab: 3, labelAr: 'تاكاكس', labelEn: 'TACACS+', enabled: false },
];
export function ssoMobileStatus(states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en') {
  return SSO_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, catalogId: c.catalogId, tab: c.tab,
    label: lang === 'ar' ? c.labelAr : c.labelEn, enabled: states[c.key]?.enabled === true,
  }));
}
