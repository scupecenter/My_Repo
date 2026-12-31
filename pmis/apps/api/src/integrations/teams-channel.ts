import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * CON-06 Teams channel delivery rules (pure).
 *
 * Microsoft does not grant app-only ChannelMessage.Send for normal channel
 * messages (app-only is migration mode only), so a channel post is either
 * the incoming webhook or a delegated (consented account) Graph post -
 * never the client-credentials token. Webhook is preferred when present;
 * an admin may choose delegated explicitly. A Graph 403 falls back to the
 * webhook exactly once.
 */
type Json = Record<string, unknown>;

export type TeamsDelivery = 'webhook' | 'delegated' | 'none';

export const TEAMS_DELEGATED_SCOPES = 'offline_access ChannelMessage.Send';

export function teamsDeliveryPlan(
  config: Json, env: Json, delegatedConnected: boolean,
): TeamsDelivery {
  const webhook = typeof env.webhook_url === 'string' && /^https:\/\/[^/\s]+/.test(env.webhook_url);
  const delegated = delegatedConnected
    && typeof config.team_id === 'string' && config.team_id !== ''
    && typeof config.channel_id === 'string' && config.channel_id !== '';
  const choice = typeof config.channel_delivery === 'string' ? config.channel_delivery : 'auto';
  if (choice === 'delegated') return delegated ? 'delegated' : webhook ? 'webhook' : 'none';
  if (choice === 'webhook') return webhook ? 'webhook' : 'none';
  return webhook ? 'webhook' : delegated ? 'delegated' : 'none';
}

export function isTeamsForbidden(error: string | null): boolean {
  return !!error && /\b403\b|Forbidden|Authorization_RequestDenied/i.test(error);
}

/** Outgoing-webhook HMAC: the security token is base64; decode before keying. */
export function teamsWebhookHmacOk(
  securityToken: string, rawBody: Buffer, givenHeader: string,
): boolean {
  if (!securityToken) return false;
  let key: Buffer;
  try { key = Buffer.from(securityToken, 'base64'); } catch { return false; }
  if (key.length === 0) return false;
  const given = givenHeader.trim().replace(/^HMAC /i, '');
  const expected = createHmac('sha256', key).update(rawBody).digest('base64');
  return given.length === expected.length
    && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** Teams outgoing-webhook reply must be a message object. */
export function teamsOutgoingReply(text: string): { type: 'message'; text: string } {
  return { type: 'message', text: text.slice(0, 2000) };
}

export function teamsDelegatedAuthorizeUrl(
  authority: string, tenantId: string, clientId: string,
  redirectUri: string, state: string,
): string {
  const q = new URLSearchParams({
    client_id: clientId, response_type: 'code', response_mode: 'query',
    redirect_uri: redirectUri, scope: TEAMS_DELEGATED_SCOPES, state,
  });
  return `${authority}/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${q.toString()}`;
}

export function teamsDelegatedTokenBody(
  clientId: string, clientSecret: string,
  grant: { code: string; redirectUri: string } | { refreshToken: string },
): string {
  const base: Record<string, string> = {
    client_id: clientId, client_secret: clientSecret, scope: TEAMS_DELEGATED_SCOPES,
  };
  if ('code' in grant) {
    return new URLSearchParams({
      ...base, grant_type: 'authorization_code', code: grant.code,
      redirect_uri: grant.redirectUri,
    }).toString();
  }
  return new URLSearchParams({
    ...base, grant_type: 'refresh_token', refresh_token: grant.refreshToken,
  }).toString();
}
