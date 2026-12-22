/**
 * Microsoft 365 files (migration 99985): SharePoint and OneDrive through Microsoft Graph.
 * Pure helpers only (no Nest, no database): cloud endpoints, OAuth token request bodies,
 * drive/item path building, config completeness, secret-envelope parsing and item mapping.
 * The service (m365-files.service.ts) owns the HTTP calls and the database doors.
 *
 * Activation model: both kinds are OFF by default. A System Admin enters every value in
 * Settings > Integrations (tenant, client, site/drive, root folder, sharing defaults,
 * decision auto-link) plus the secret envelope, then flips the toggle. Nothing else is
 * needed to go live: no code change, no environment variable, no restart.
 */

export type M365Kind = 'sharepoint' | 'onedrive';
export const M365_KINDS: readonly M365Kind[] = ['sharepoint', 'onedrive'];

export type M365Cloud = 'global' | 'gcc' | 'gcc_high' | 'dod' | 'china';

export interface M365Endpoints {
  /** OAuth authority host, e.g. login.microsoftonline.com */
  authority: string;
  /** Graph base, e.g. https://graph.microsoft.com/v1.0 */
  graphBase: string;
  /** Graph resource for the client-credentials scope (<resource>/.default). */
  graphResource: string;
}

const CLOUDS: Record<M365Cloud, M365Endpoints> = {
  global: {
    authority: 'login.microsoftonline.com',
    graphBase: 'https://graph.microsoft.com/v1.0',
    graphResource: 'https://graph.microsoft.com',
  },
  gcc: {
    authority: 'login.microsoftonline.com',
    graphBase: 'https://graph.microsoft.com/v1.0',
    graphResource: 'https://graph.microsoft.com',
  },
  gcc_high: {
    authority: 'login.microsoftonline.us',
    graphBase: 'https://graph.microsoft.us/v1.0',
    graphResource: 'https://graph.microsoft.us',
  },
  dod: {
    authority: 'login.microsoftonline.us',
    graphBase: 'https://dod-graph.microsoft.us/v1.0',
    graphResource: 'https://dod-graph.microsoft.us',
  },
  china: {
    authority: 'login.chinacloudapi.cn',
    graphBase: 'https://microsoftgraph.chinacloudapi.cn/v1.0',
    graphResource: 'https://microsoftgraph.chinacloudapi.cn',
  },
};

export function m365Endpoints(cloud: unknown): M365Endpoints {
  return CLOUDS[(typeof cloud === 'string' && cloud in CLOUDS ? cloud : 'global') as M365Cloud];
}

export type M365AuthMode = 'client_credentials' | 'delegated_refresh';

/** Delegated scopes requested with the refresh token (Files + Sites, read/write). */
export function m365DelegatedScope(endpoints: M365Endpoints): string {
  const r = endpoints.graphResource;
  return `${r}/Files.ReadWrite.All ${r}/Sites.ReadWrite.All offline_access`;
}

export interface M365SecretEnvelope {
  client_secret?: string;
  refresh_token?: string;
}

/**
 * The stored secret is one JSON envelope so both credential forms stay encrypted in the
 * single secret slot (never returned): {"client_secret": "..."} for app-only access, or
 * {"client_secret": "...", "refresh_token": "..."} for delegated access. A bare string is
 * accepted as the client secret so an admin can paste just the secret value.
 */
export function parseM365Secret(raw: string | null): M365SecretEnvelope {
  if (!raw) return {};
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) return {};
  if (!trimmed.startsWith('{')) return { client_secret: trimmed };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const o = parsed as Record<string, unknown>;
    return {
      client_secret: typeof o.client_secret === 'string' && o.client_secret ? o.client_secret : undefined,
      refresh_token: typeof o.refresh_token === 'string' && o.refresh_token ? o.refresh_token : undefined,
    };
  } catch {
    return {};
  }
}

export interface M365Config {
  tenant_id?: string;
  client_id?: string;
  auth_mode?: M365AuthMode;
  cloud?: M365Cloud;
  site_hostname?: string;
  site_path?: string;
  drive_id?: string;
  user_principal_name?: string;
  root_folder?: string;
  decision_folder?: string;
  auto_link_decisions?: boolean;
  sharing_scope?: 'anonymous' | 'organization' | 'users';
  sharing_type?: 'view' | 'edit' | 'embed';
  max_upload_mb?: number;
  file_events?: string[];
  oauth_redirect_uri?: string;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function m365Config(raw: Record<string, unknown>): M365Config {
  return {
    tenant_id: str(raw.tenant_id),
    client_id: str(raw.client_id),
    auth_mode: raw.auth_mode === 'delegated_refresh' ? 'delegated_refresh' : 'client_credentials',
    cloud: (typeof raw.cloud === 'string' && raw.cloud in CLOUDS ? raw.cloud : 'global') as M365Cloud,
    site_hostname: str(raw.site_hostname),
    site_path: str(raw.site_path),
    drive_id: str(raw.drive_id),
    user_principal_name: str(raw.user_principal_name),
    root_folder: str(raw.root_folder),
    decision_folder: str(raw.decision_folder),
    auto_link_decisions: raw.auto_link_decisions === true,
    sharing_scope: (['anonymous', 'organization', 'users'].includes(String(raw.sharing_scope))
      ? raw.sharing_scope
      : 'organization') as M365Config['sharing_scope'],
    sharing_type: (['view', 'edit', 'embed'].includes(String(raw.sharing_type))
      ? raw.sharing_type
      : 'view') as M365Config['sharing_type'],
    max_upload_mb: typeof raw.max_upload_mb === 'number' && raw.max_upload_mb > 0 ? raw.max_upload_mb : 25,
    file_events: Array.isArray(raw.file_events) ? raw.file_events.filter((e): e is string => typeof e === 'string') : undefined,
    oauth_redirect_uri: str(raw.oauth_redirect_uri),
  };
}

/** Every value an admin must enter before the kind can be enabled; empty means ready to activate. */
export function m365MissingConfig(kind: M365Kind, cfg: M365Config, secret: M365SecretEnvelope): string[] {
  const missing: string[] = [];
  if (!cfg.tenant_id) missing.push('tenant_id');
  if (!cfg.client_id) missing.push('client_id');
  if (!secret.client_secret) missing.push('secret.client_secret');
  if (cfg.auth_mode === 'delegated_refresh' && !secret.refresh_token) missing.push('secret.refresh_token');
  if (!cfg.drive_id) {
    if (kind === 'sharepoint') {
      if (!cfg.site_hostname) missing.push('site_hostname');
      if (!cfg.site_path) missing.push('site_path');
    } else if (!cfg.user_principal_name && cfg.auth_mode !== 'delegated_refresh') {
      // App-only OneDrive access needs the drive owner; delegated access uses /me/drive.
      missing.push('user_principal_name');
    }
  }
  return missing;
}

/** OAuth2 token request (form body) for the configured auth mode. */
export function m365TokenRequest(
  cfg: M365Config,
  secret: M365SecretEnvelope,
): { url: string; body: string } {
  const ep = m365Endpoints(cfg.cloud);
  const url = `https://${ep.authority}/${encodeURIComponent(cfg.tenant_id ?? '')}/oauth2/v2.0/token`;
  const params = new URLSearchParams({ client_id: cfg.client_id ?? '' });
  if (cfg.auth_mode === 'delegated_refresh') {
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', secret.refresh_token ?? '');
    params.set('scope', m365DelegatedScope(ep));
    if (secret.client_secret) params.set('client_secret', secret.client_secret);
  } else {
    params.set('grant_type', 'client_credentials');
    params.set('client_secret', secret.client_secret ?? '');
    params.set('scope', `${ep.graphResource}/.default`);
  }
  return { url, body: params.toString() };
}

/**
 * Graph path prefix for the configured drive:
 *  - explicit drive_id            -> /drives/{id}
 *  - SharePoint site              -> /sites/{hostname}:{site_path}:/drive
 *  - OneDrive owner (app-only)    -> /users/{upn}/drive
 *  - OneDrive delegated           -> /me/drive
 */
export function m365DrivePath(kind: M365Kind, cfg: M365Config): string {
  if (cfg.drive_id) return `/drives/${encodeURIComponent(cfg.drive_id)}`;
  if (kind === 'sharepoint') {
    const path = (cfg.site_path ?? '').startsWith('/') ? cfg.site_path : `/${cfg.site_path ?? ''}`;
    return `/sites/${encodeURIComponent(cfg.site_hostname ?? '')}:${path}:/drive`;
  }
  if (cfg.user_principal_name) return `/users/${encodeURIComponent(cfg.user_principal_name)}/drive`;
  return '/me/drive';
}

/** Encode a folder path for Graph addressing: /root:/a/b: (empty path = drive root). */
export function m365ItemPathRef(path: string | undefined): string {
  const clean = (path ?? '').split('/').map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return '/root';
  return `/root:/${clean.map(encodeURIComponent).join('/')}:`;
}

export function m365JoinPath(base: string | undefined, name: string): string {
  const clean = (base ?? '').split('/').map((s) => s.trim()).filter(Boolean);
  return [...clean, name].join('/');
}

/** File names Graph/SharePoint refuse; reject early with a clear validation error. */
export function m365ValidFileName(name: string): boolean {
  return name.trim().length >= 1 && name.length <= 255 && !/[\\/:*?"<>|#%]/.test(name) && !name.endsWith('.');
}

export interface M365Item {
  id: string;
  name: string;
  is_folder: boolean;
  size: number | null;
  web_url: string | null;
  mime_type: string | null;
  created_at: string | null;
  modified_at: string | null;
  drive_id: string | null;
  download_url: string | null;
  child_count: number | null;
}

export function mapM365Item(raw: Record<string, unknown>): M365Item {
  const file = (raw.file as Record<string, unknown> | undefined) ?? undefined;
  const folder = (raw.folder as Record<string, unknown> | undefined) ?? undefined;
  const parent = (raw.parentReference as Record<string, unknown> | undefined) ?? undefined;
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    is_folder: folder !== undefined,
    size: typeof raw.size === 'number' ? raw.size : null,
    web_url: typeof raw.webUrl === 'string' ? raw.webUrl : null,
    mime_type: file && typeof file.mimeType === 'string' ? file.mimeType : null,
    created_at: typeof raw.createdDateTime === 'string' ? raw.createdDateTime : null,
    modified_at: typeof raw.lastModifiedDateTime === 'string' ? raw.lastModifiedDateTime : null,
    drive_id: parent && typeof parent.driveId === 'string' ? parent.driveId : null,
    download_url: typeof raw['@microsoft.graph.downloadUrl'] === 'string'
      ? (raw['@microsoft.graph.downloadUrl'] as string)
      : null,
    child_count: folder && typeof folder.childCount === 'number' ? folder.childCount : null,
  };
}

export function m365InviteBody(input: {
  recipients: string[];
  roles: string[];
  require_sign_in?: boolean;
  send_invitation?: boolean;
  message?: string;
}): Record<string, unknown> {
  return {
    recipients: input.recipients.map((email) => ({ email })),
    roles: input.roles,
    requireSignIn: input.require_sign_in ?? true,
    sendInvitation: input.send_invitation ?? true,
    ...(input.message ? { message: input.message } : {}),
  };
}

export function m365CreateLinkBody(input: {
  type: string;
  scope: string;
  password?: string;
  expiration?: string;
}): Record<string, unknown> {
  return {
    type: input.type,
    scope: input.scope,
    ...(input.password ? { password: input.password } : {}),
    ...(input.expiration ? { expirationDateTime: input.expiration } : {}),
  };
}

/** Decision document file name: stable per decision so re-linking replaces, never duplicates. */
export function m365DecisionFileName(decisionId: string, requested?: string): string {
  if (requested && m365ValidFileName(requested)) return requested;
  return `decision-${decisionId}.txt`;
}

export function m365DecisionDocument(input: {
  decision_id: string;
  meeting_id: string;
  body: string;
  created_at: string | null;
}): string {
  return [
    `Decision: ${input.decision_id}`,
    `Meeting: ${input.meeting_id}`,
    `Created: ${input.created_at ?? ''}`,
    '',
    input.body,
    '',
  ].join('\n');
}

/** Interactive OAuth (delegated): the authorize URL an admin opens once to grant access;
 *  Microsoft redirects back with a code the API exchanges for the refresh token, which is
 *  then stored in the encrypted secret envelope. No token is ever fetched by hand. */
export function m365AuthorizeUrl(cfg: M365Config, state: string): string {
  const ep = m365Endpoints(cfg.cloud);
  const params = new URLSearchParams({
    client_id: cfg.client_id ?? '',
    response_type: 'code',
    redirect_uri: cfg.oauth_redirect_uri ?? '',
    response_mode: 'query',
    scope: m365DelegatedScope(ep),
    state,
  });
  return `https://${ep.authority}/${encodeURIComponent(cfg.tenant_id ?? '')}/oauth2/v2.0/authorize?${params.toString()}`;
}

/** Authorization-code exchange body for the OAuth callback. */
export function m365CodeExchangeBody(cfg: M365Config, secret: M365SecretEnvelope, code: string): string {
  const ep = m365Endpoints(cfg.cloud);
  const params = new URLSearchParams({
    client_id: cfg.client_id ?? '',
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.oauth_redirect_uri ?? '',
    scope: m365DelegatedScope(ep),
  });
  if (secret.client_secret) params.set('client_secret', secret.client_secret);
  return params.toString();
}
