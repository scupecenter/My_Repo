/**
 * CON-05: the one PublicUrl builder. The server builds every provider
 * redirect/webhook address from system.public_url (Settings) with the
 * server environment as fallback, always under /api/v1. The screen only
 * displays and copies these values; it never builds its own address.
 */
export const PROVIDER_URL_PATHS = {
  teams: { webhook: '/api/v1/integrations/teams/webhook' },
  jira: { webhook: '/api/v1/integrations/jira/webhook' },
  slack: {
    webhook: '/api/v1/integrations/slack/events',
    oauth_callback: '/api/v1/integrations/slack/oauth/callback',
  },
  zoom: {
    webhook: '/api/v1/integrations/zoom/webhook',
    oauth_callback: '/api/v1/integrations/zoom/oauth/callback',
  },
  google_meet: { oauth_callback: '/api/v1/integrations/google-meet/oauth/callback' },
  m365: { oauth_callback: '/api/v1/settings/integrations/external/sharepoint/files/oauth/callback' },
  esign: { webhook: '/api/v1/integrations/esign/callback' },
} as const;

export type ProviderUrlKind = keyof typeof PROVIDER_URL_PATHS;

/** Settings value wins; environment is the fallback. Trailing slashes trimmed. */
export function resolvePublicOrigin(settingsValue: unknown, envValue: unknown): string | null {
  for (const v of [settingsValue, envValue]) {
    if (typeof v === 'string' && /^https:\/\/[^/\s]+/.test(v.trim())) {
      return v.trim().replace(/\/+$/, '');
    }
  }
  return null;
}

export function providerUrls(origin: string | null): Record<string, Record<string, string | null>> {
  const out: Record<string, Record<string, string | null>> = {};
  for (const [kind, paths] of Object.entries(PROVIDER_URL_PATHS)) {
    out[kind] = {};
    for (const [name, path] of Object.entries(paths)) {
      out[kind][name] = origin ? `${origin}${path}` : null;
    }
  }
  return out;
}

export function providerUrl(origin: string | null, kind: ProviderUrlKind, name: string): string | null {
  const paths = PROVIDER_URL_PATHS[kind] as Record<string, string>;
  return origin && paths[name] ? `${origin}${paths[name]}` : null;
}
