import { createHash } from 'node:crypto';

/**
 * Package 10 (SSO: OIDC/SAML/LDAP/Entra/Passkeys) activation contract.
 * The protocol stacks live in oidc.ts / saml.ts / ldap.ts and the settings
 * screen in SsoSettings; this module is the nine-point gate over them:
 * OFF by default, sealed secrets only (zero env fallback), a successful
 * Test Connection for the exact configuration fingerprint before enabling,
 * certificate expiry/rotation refusal, and the complete-delete plan.
 * Pure functions; no secret material in any return value.
 */
export type SsoProtocol = 'oidc' | 'saml' | 'ldap' | 'entra' | 'passkeys' | 'scim';

/** Catalog registration (package 10): one identity-owned SSO connector. */
export const SSO_CONNECTOR_REGISTRATION = { kind: 'sso', category: 'identity', owner_engine: 'identity', capabilities: ['oidc', 'saml', 'ldap', 'scim', 'passkeys'] } as const;

export interface SsoGateConfig {
  protocol: SsoProtocol;
  enabled: boolean;
  /** Issuer / IdP entity id / LDAP host, as entered on the screen. */
  endpoint: string;
  clientId: string;
  /** True when the client secret / bind password is sealed in the vault. */
  secretSealed: boolean;
  /** SHA-256 of the sealed envelope (never the secret); rotation changes the fingerprint. */
  secretDigest?: string;
  /** SHA-256 of every non-secret configuration field (mapping, domains, JIT,
   *  group sync, URLs): changing any of them while enabled needs a fresh test. */
  configDigest?: string;
  /** True when any value still comes from an env fallback (refused). */
  envFallback: boolean;
  /** Signing-certificate expiry (SAML/OIDC), ISO date or null. */
  certificateExpiresAt?: string | null;
}

export function ssoConfigProblems(cfg: SsoGateConfig, now: Date = new Date()): string[] {
  const problems: string[] = [];
  if (cfg.envFallback) problems.push('env_fallback_refused');
  if (cfg.protocol !== 'passkeys' && !cfg.endpoint) problems.push('endpoint_required');
  if ((cfg.protocol === 'oidc' || cfg.protocol === 'entra') && !cfg.clientId) {
    problems.push('client_id_required');
  }
  if (cfg.protocol !== 'passkeys' && !cfg.secretSealed) problems.push('secret_not_sealed');
  if (cfg.endpoint && cfg.protocol !== 'ldap') {
    try {
      const url = new URL(cfg.endpoint);
      if (url.protocol !== 'https:') problems.push('endpoint_not_https');
    } catch { problems.push('endpoint_not_a_url'); }
  }
  if (cfg.certificateExpiresAt) {
    const expiry = Date.parse(cfg.certificateExpiresAt);
    if (!Number.isFinite(expiry)) problems.push('certificate_expiry_invalid');
    else if (expiry <= now.getTime()) problems.push('certificate_expired');
  }
  return problems;
}

/** Fingerprint of the exact configuration; the sealed-envelope digest already
 * covers certificate/secret rotation, expiry itself is a config problem. */
export function ssoFingerprint(cfg: SsoGateConfig): string {
  return createHash('sha256').update(JSON.stringify({
    p: cfg.protocol, e: cfg.endpoint.toLowerCase(), c: cfg.clientId,
    s: cfg.secretSealed, d: cfg.secretDigest ?? '', g: cfg.configDigest ?? '',
  })).digest('hex');
}

export function ssoActivationVerdict(input: {
  cfg: SsoGateConfig; testedFingerprint: string | null; testOk: boolean; now?: Date;
}): { allowed: boolean; reason: string } {
  if (!input.cfg.enabled) return { allowed: true, reason: 'off' };
  const problems = ssoConfigProblems(input.cfg, input.now);
  if (problems.length) return { allowed: false, reason: problems[0]! };
  if (!input.testOk || input.testedFingerprint !== ssoFingerprint(input.cfg)) {
    return { allowed: false, reason: 'test_connection_required' };
  }
  return { allowed: true, reason: 'tested' };
}

/** Days until the signing certificate expires; negative when expired. */
export function ssoCertificateDaysLeft(
  expiresAt: string | null, now: Date = new Date(),
): number | null {
  if (!expiresAt) return null;
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return null;
  return Math.floor((expiry - now.getTime()) / 86_400_000);
}

export function ssoDeletePlan(protocol: SsoProtocol): string[] {
  return [
    `delete ${protocol} configuration`,
    `delete sealed ${protocol} secrets and certificates`,
    `unregister ${protocol} webhook/subscription links`,
    'keep historical audit log read-only',
  ];
}
