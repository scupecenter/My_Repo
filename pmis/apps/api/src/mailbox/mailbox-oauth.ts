/**
 * CON-10: a user connects a Microsoft or Google mailbox with two clicks.
 * The admin saves ONE mail app (tenant, client id, sealed client secret) in
 * Settings > Mail > Module; the user presses Connect and the server runs
 * authorization-code + PKCE, seals the refresh token per account and never
 * asks anyone to obtain a refresh token by hand. Pure builders only: the
 * service owns state storage, sealing and the token exchange. Ships OFF.
 */
import { createHash, randomBytes } from 'node:crypto';

export type MailboxOAuthProvider = 'microsoft' | 'google';

export interface MailboxOAuthApp {
  provider: MailboxOAuthProvider;
  tenantId?: string;
  clientId: string;
  clientSecret?: string;
  syncIntervalMinutes: number;
  enabled: boolean;
}

export const MICROSOFT_MAIL_SCOPES = 'offline_access https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read';
export const GOOGLE_MAIL_SCOPES = 'openid email https://www.googleapis.com/auth/gmail.modify';

/** PKCE pair (RFC 7636, S256): verifier stays sealed server-side, challenge goes to the provider. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function newOAuthState(): string {
  return randomBytes(32).toString('base64url');
}

export function oauthStateHash(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}

/** The redirect URI must be https on this system (http only for a local dev host). */
export function redirectUriProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return 'The redirect URI must be a URL.'; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return 'The redirect URI must be https.';
  if (u.username || u.password) return 'The redirect URI must not carry credentials.';
  if (!u.pathname.endsWith('/mailbox/oauth/callback')) return 'The redirect URI must end with /mailbox/oauth/callback.';
  return null;
}

/** The provider consent URL the Connect button opens (code + PKCE + state). */
export function mailboxAuthorizeUrl(app: MailboxOAuthApp, redirectUri: string, state: string, challenge: string): string {
  const problem = redirectUriProblem(redirectUri);
  if (problem) throw new Error(problem);
  if (app.provider === 'microsoft') {
    if (!app.tenantId) throw new Error('microsoft mailbox connect needs the tenant id in Settings > Mail > Module');
    const q = new URLSearchParams({
      client_id: app.clientId, response_type: 'code', redirect_uri: redirectUri,
      response_mode: 'query', scope: MICROSOFT_MAIL_SCOPES, state,
      code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    return `https://login.microsoftonline.com/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/authorize?${q.toString()}`;
  }
  const q = new URLSearchParams({
    client_id: app.clientId, response_type: 'code', redirect_uri: redirectUri,
    scope: GOOGLE_MAIL_SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

/** The code-exchange call at the callback (confidential client: secret + PKCE verifier). */
export function mailboxTokenExchange(app: MailboxOAuthApp, code: string, redirectUri: string, verifier: string):
  { url: string; body: string } {
  if (app.provider === 'microsoft') {
    if (!app.tenantId) throw new Error('microsoft mailbox connect needs the tenant id in Settings > Mail > Module');
    return {
      url: `https://login.microsoftonline.com/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/token`,
      body: new URLSearchParams({
        client_id: app.clientId, grant_type: 'authorization_code', code,
        redirect_uri: redirectUri, code_verifier: verifier, scope: MICROSOFT_MAIL_SCOPES,
        ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
      }).toString(),
    };
  }
  return {
    url: 'https://oauth2.googleapis.com/token',
    body: new URLSearchParams({
      client_id: app.clientId, grant_type: 'authorization_code', code,
      redirect_uri: redirectUri, code_verifier: verifier,
      ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
    }).toString(),
  };
}

/** The profile call that names the connected mailbox (never trust a typed address). */
export function mailboxProfileCall(provider: MailboxOAuthProvider, accessToken: string):
  { url: string; headers: Record<string, string> } {
  return provider === 'microsoft'
    ? { url: 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName', headers: { authorization: `Bearer ${accessToken}` } }
    : { url: 'https://openidconnect.googleapis.com/v1/userinfo', headers: { authorization: `Bearer ${accessToken}` } };
}

export function mailboxAddressOf(provider: MailboxOAuthProvider, profile: Record<string, unknown>): string | null {
  const v = provider === 'microsoft'
    ? (typeof profile.mail === 'string' && profile.mail ? profile.mail : profile.userPrincipalName)
    : profile.email;
  return typeof v === 'string' && /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(v) ? v : null;
}

/**
 * Revoked-consent detection: the provider token errors that mean the user
 * (or their admin) withdrew consent, so the account must alert and ask for
 * a reconnect instead of retrying silently forever.
 */
export function isRevokedConsentError(detail: string): boolean {
  return /invalid_grant|AADSTS65001|AADSTS700082|AADSTS50173|consent.*(revoked|required)|token.*revoked/i.test(detail);
}

/** Sync interval the admin may choose in the UI (minutes); the job itself ships OFF. */
export function syncIntervalProblem(minutes: unknown): string | null {
  return Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= 1440
    ? null : 'The sync interval is 1 to 1440 minutes.';
}
