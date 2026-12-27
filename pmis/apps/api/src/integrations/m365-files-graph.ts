const stripTrailingDots = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '.') e -= 1; return s.slice(0, e); };
/**
 * Microsoft 365 files (migration 99966): SharePoint and OneDrive through Microsoft Graph.
 * Pure helpers only (no Nest, no database): cloud endpoints, OAuth token request bodies,
 * drive/item path building, config completeness, secret-envelope parsing and item mapping.
 * The service (m365-files.service.ts) owns the HTTP calls and the database doors.
 *
 * Activation model: both kinds are OFF by default. A System Admin enters every value in
 * Settings > Integrations (tenant, client, site/drive, root folder, sharing defaults,
 * decision auto-link) plus the secret envelope, then flips the toggle. Nothing else is
 * needed to go live: no code change, no environment variable, no restart.
 */

import { createHash } from 'node:crypto';

export type M365Kind = 'sharepoint' | 'onedrive';
export const M365_KINDS: readonly M365Kind[] = ['sharepoint', 'onedrive'];

type M365Cloud = 'global' | 'gcc' | 'gcc_high' | 'dod' | 'china';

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

/**
 * SSRF / token-leak allowlist for every absolute URL Microsoft Graph hands back
 * (copy-monitor Location, upload-session uploadUrl, item downloadUrl). Graph is
 * trusted to name its own hosts, never to name an arbitrary one: a compromised
 * or spoofed response must not steer the bearer token, an upload chunk or a
 * download fetch to an attacker or internal address. Rules for both checks:
 * https only, no credentials in the URL, no explicit non-443 port, no IP
 * literal, and the host must match exactly or on a dot boundary (so
 * `evilsharepoint.com` and `sharepoint.com.evil.example` never pass).
 */
function m365UrlHost(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if (u.port && u.port !== '443') return null;
  const host = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host.includes(':') || /^[0-9.]+$/.test(host)) return null;
  return host;
}

const hostIs = (host: string, suffix: string): boolean =>
  host === suffix || host.endsWith(`.${suffix}`);

/**
 * A URL that will carry the Graph bearer token: only the exact Graph host of
 * the configured cloud (global/gcc graph.microsoft.com, gcc_high
 * graph.microsoft.us, dod dod-graph.microsoft.us, china
 * microsoftgraph.chinacloudapi.cn). No suffixes, no other cloud.
 */
export function m365GraphUrlAllowed(raw: unknown, cloud: unknown): boolean {
  const host = m365UrlHost(raw);
  if (!host) return false;
  return host === new URL(m365Endpoints(cloud).graphBase).hostname;
}

/**
 * A pre-authenticated transfer URL (upload session, download): no token is
 * sent, but the fetch still leaves the server, so only real Microsoft
 * SharePoint / OneDrive hosts pass, across the sovereign clouds.
 */
const M365_TRANSFER_SUFFIXES = [
  'sharepoint.com', // SharePoint Online + OneDrive for Business (*-my.sharepoint.com)
  'sharepoint.us', // GCC High
  'sharepoint-mil.us', // DoD
  'sharepoint.cn', // China (21Vianet)
  'onedrive.com', // api.onedrive.com upload sessions
  '1drv.com', // personal OneDrive content (public.dm.files.1drv.com)
] as const;
const M365_TRANSFER_HOSTS = [
  'onedrive.live.com',
  'storage.live.com',
  'graph.microsoft.com',
  'graph.microsoft.us',
  'dod-graph.microsoft.us',
  'microsoftgraph.chinacloudapi.cn',
] as const;

export function m365TransferUrlAllowed(raw: unknown): boolean {
  const host = m365UrlHost(raw);
  if (!host) return false;
  return (M365_TRANSFER_HOSTS as readonly string[]).includes(host)
    || M365_TRANSFER_SUFFIXES.some((suffix) => hostIs(host, suffix));
}

type M365AuthMode = 'client_credentials' | 'delegated_refresh';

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

export type M365SyncDirection = 'two_way' | 'inbound' | 'outbound';
export type M365SyncConflict = 'manual' | 'external_wins' | 'local_wins';

export interface M365Config {
  tenant_id?: string;
  client_id?: string;
  auth_mode?: M365AuthMode;
  cloud?: M365Cloud;
  site_hostname?: string;
  site_path?: string;
  drive_id?: string;
  /** Display name of the library (drive) the admin picked from the libraries list. */
  library_name?: string;
  user_principal_name?: string;
  root_folder?: string;
  decision_folder?: string;
  auto_link_on_decision?: boolean;
  sharing_scope?: 'anonymous' | 'organization' | 'users';
  sharing_type?: 'view' | 'edit' | 'embed';
  max_upload_mb?: number;
  file_events?: string[];
  oauth_redirect_uri?: string;
  /** Two-way synchronization rules (point 22): off until the admin enables them. */
  sync_enabled?: boolean;
  direction?: M365SyncDirection;
  conflict_policy?: M365SyncConflict;
  sync_interval_minutes?: number;
  sync_delete_propagation?: boolean;
  sync_folder?: string;
  // No sync item ceiling (package 15): a legacy sync_max_items in saved config
  // is accepted by the settings schema and ignored here; scans are complete.
  /** Custom inbound field mapping (package 15): local link fields from the remote item.
   * Keys: entity_type, relation, local_id_template, name_template; placeholders
   * {name} {path} {item_id} {drive_id}. Absent = document / path / synchronized. */
  sync_field_map?: Record<string, string>;
  /** Default folder templates per entity; placeholders {name} {local_id} {register} {entity_type} {year}. */
  project_folder_template?: string;
  record_folder_template?: string;
  register_folder_template?: string;
  /** Comma-separated subfolders created inside every default folder. */
  default_subfolders?: string;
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
    library_name: str(raw.library_name),
    user_principal_name: str(raw.user_principal_name),
    root_folder: str(raw.root_folder),
    decision_folder: str(raw.decision_folder),
    auto_link_on_decision: raw.auto_link_on_decision === true,
    sync_enabled: raw.sync_enabled === true,
    direction: (['two_way', 'inbound', 'outbound'].includes(String(raw.direction))
      ? raw.direction
      : 'two_way') as M365SyncDirection,
    conflict_policy: (['manual', 'external_wins', 'local_wins'].includes(String(raw.conflict_policy))
      ? raw.conflict_policy
      : 'manual') as M365SyncConflict,
    sync_interval_minutes: typeof raw.sync_interval_minutes === 'number'
      && raw.sync_interval_minutes >= 5 && raw.sync_interval_minutes <= 1440
      ? Math.trunc(raw.sync_interval_minutes) : 60,
    sync_delete_propagation: raw.sync_delete_propagation === true,
    sync_folder: str(raw.sync_folder),
    sync_field_map: (raw.sync_field_map && typeof raw.sync_field_map === 'object' && !Array.isArray(raw.sync_field_map)
      ? Object.fromEntries(Object.entries(raw.sync_field_map as Record<string, unknown>)
          .filter(([k, v]) => ['entity_type', 'relation', 'local_id_template', 'name_template'].includes(k)
            && typeof v === 'string' && v.trim() && v.length <= 300)
          .map(([k, v]) => [k, (v as string).trim()]))
      : undefined),
    project_folder_template: str(raw.project_folder_template),
    record_folder_template: str(raw.record_folder_template),
    register_folder_template: str(raw.register_folder_template),
    default_subfolders: str(raw.default_subfolders),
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
    // A download URL on a non-Microsoft host is dropped, never handed to a
    // client or fetched by the round-trip probe (SSRF allowlist above).
    download_url: m365TransferUrlAllowed(raw['@microsoft.graph.downloadUrl'])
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

/**
 * Document libraries (drives) the admin can pick from (point 22): a SharePoint
 * site lists its libraries, OneDrive lists the owner's drives. The picked
 * library id is stored as drive_id and then wins over the site/owner default
 * in m365DrivePath, so selecting a library is a settings change only.
 */
export function m365LibrariesPath(kind: M365Kind, cfg: M365Config): string {
  if (kind === 'sharepoint') {
    const path = (cfg.site_path ?? '').startsWith('/') ? cfg.site_path : `/${cfg.site_path ?? ''}`;
    return `/sites/${encodeURIComponent(cfg.site_hostname ?? '')}:${path}:/drives?$select=id,name,driveType,webUrl,quota,owner`;
  }
  if (cfg.user_principal_name) {
    return `/users/${encodeURIComponent(cfg.user_principal_name)}/drives?$select=id,name,driveType,webUrl,quota,owner`;
  }
  return '/me/drives?$select=id,name,driveType,webUrl,quota,owner';
}

export interface M365Library {
  id: string;
  name: string;
  drive_type: string | null;
  web_url: string | null;
  quota_total: number | null;
  quota_used: number | null;
  selected: boolean;
}

export function mapM365Library(raw: Record<string, unknown>, selectedDriveId: string | undefined): M365Library {
  const quota = (raw.quota as Record<string, unknown> | undefined) ?? undefined;
  const id = String(raw.id ?? '');
  return {
    id,
    name: String(raw.name ?? ''),
    drive_type: typeof raw.driveType === 'string' ? raw.driveType : null,
    web_url: typeof raw.webUrl === 'string' ? raw.webUrl : null,
    quota_total: quota && typeof quota.total === 'number' ? quota.total : null,
    quota_used: quota && typeof quota.used === 'number' ? quota.used : null,
    selected: Boolean(selectedDriveId) && id === selectedDriveId,
  };
}

/** One path segment made safe for SharePoint: no reserved characters, no traversal, bounded. */
function m365SafeSegment(value: string): string {
  const clean = stripTrailingDots(value.replace(/[\\/:*?"<>|#%]/g, '-').replace(/\s+/g, ' ').trim()
    .replace(/^\.+/, '').slice(0, 120).trim());
  return clean || 'unnamed';
}

export type M365FolderEntity = 'project' | 'record' | 'register' | 'decision' | 'document'
  | 'task' | 'site' | 'contractor' | 'invoice';

const DEFAULT_FOLDER_TEMPLATES: Record<M365FolderEntity, string> = {
  project: 'Projects/{name}-{local_id}',
  record: 'Records/{register}/{local_id}',
  register: 'Registers/{register}',
  decision: 'Decisions/{year}',
  document: 'Documents/{local_id}',
  task: 'Tasks/{local_id}',
  site: 'Sites/{name}-{local_id}',
  contractor: 'Contractors/{name}-{local_id}',
  invoice: 'Invoices/{year}/{local_id}',
};

/**
 * The default folder for one project/record/register (point 22), from the
 * admin template in Settings or the built-in default. Every substituted value
 * and every template segment is sanitized, so a name can never escape the
 * configured root folder or create a path SharePoint would refuse.
 */
export function m365DefaultFolderPath(
  cfg: M365Config,
  input: { entity_type: M365FolderEntity; local_id: string; name?: string; register?: string },
  now = new Date(),
): string {
  const template = input.entity_type === 'project'
    ? cfg.project_folder_template
    : input.entity_type === 'record'
      ? cfg.record_folder_template
      : input.entity_type === 'register'
        ? cfg.register_folder_template
        : undefined;
  const raw = (template && template.trim()) || DEFAULT_FOLDER_TEMPLATES[input.entity_type];
  const values: Record<string, string> = {
    name: m365SafeSegment(input.name || input.local_id),
    local_id: m365SafeSegment(input.local_id),
    register: m365SafeSegment(input.register || 'general'),
    entity_type: input.entity_type,
    year: String(now.getUTCFullYear()),
  };
  const segments = raw.split('/')
    .map((seg) => seg.replace(/\{([a-z_]+)\}/g, (_m, key: string) => values[key] ?? ''))
    .map((seg) => m365SafeSegment(seg))
    .filter((seg) => seg !== 'unnamed' || raw.includes('unnamed'));
  return m365JoinPath(cfg.root_folder, segments.join('/'));
}

/** Subfolders created inside a default folder; the admin list wins, else the standard set. */
export function m365DefaultSubfolders(cfg: M365Config): string[] {
  const raw = cfg.default_subfolders?.split(',').map((s) => s.trim()).filter(Boolean);
  const list = raw && raw.length > 0 ? raw : ['Documents', 'Decisions', 'Correspondence'];
  return [...new Set(list.map(m365SafeSegment))].slice(0, 20);
}

export interface M365SyncRemoteItem {
  id: string;
  name: string;
  path: string;
  size: number | null;
  modified_at: string | null;
  etag: string | null;
  web_url: string | null;
  drive_id: string | null;
}

export interface M365SyncStateRow {
  item_id: string;
  name: string;
  path: string;
  size: number | null;
  modified_at: string | null;
  etag: string | null;
  synced_at: string | null;
}

export interface M365SyncLinkRow {
  id: string;
  item_id: string;
  name: string;
  entity_type: string;
  local_id: string;
  updated_at: string | null;
}

type M365SyncActionKind =
  | 'link_remote' | 'update_link' | 'rename_remote' | 'unlink_deleted'
  | 'report_missing' | 'report_conflict' | 'reupload_decision' | 'noop';

export interface M365SyncAction {
  kind: M365SyncActionKind;
  item_id: string;
  reason: string;
}

const stamp = (iso: string | null): number => {
  const n = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
};

/**
 * The two-way synchronization plan (point 22). Remote is the library scan,
 * state is what the last sync saw, links are the system records pointing at
 * files. Direction gates which side may be written; the conflict policy
 * decides only when BOTH sides changed since the last sync (manual reports
 * and writes nothing); delete propagation must be explicitly enabled before
 * a vanished remote file unlinks its system record. A decision link whose
 * file vanished is re-uploaded outbound, because the decision document is
 * the one local content the system can always regenerate.
 */
export function m365SyncPlan(input: {
  remote: M365SyncRemoteItem[];
  state: M365SyncStateRow[];
  links: M365SyncLinkRow[];
  direction: M365SyncDirection;
  conflict_policy: M365SyncConflict;
  delete_propagation: boolean;
  scan_complete: boolean;
}): M365SyncAction[] {
  const actions: M365SyncAction[] = [];
  const stateById = new Map(input.state.map((s) => [s.item_id, s]));
  const linksByItem = new Map<string, M365SyncLinkRow[]>();
  for (const l of input.links) {
    const list = linksByItem.get(l.item_id) ?? [];
    list.push(l);
    linksByItem.set(l.item_id, list);
  }
  const canInbound = input.direction !== 'outbound';
  const canOutbound = input.direction !== 'inbound';
  const remoteIds = new Set<string>();
  for (const item of input.remote) {
    remoteIds.add(item.id);
    const prev = stateById.get(item.id);
    const links = linksByItem.get(item.id) ?? [];
    const remoteChanged = !prev
      || prev.name !== item.name || prev.path !== item.path
      || (item.etag !== null && prev.etag !== null && item.etag !== prev.etag)
      || stamp(item.modified_at) > stamp(prev.modified_at);
    const localChanged = prev !== undefined && links.some(
      (l) => stamp(l.updated_at) > stamp(prev.synced_at) && l.name !== prev.name);
    if (!prev && links.length === 0) {
      actions.push(canInbound
        ? { kind: 'link_remote', item_id: item.id, reason: 'remote file has no system link yet' }
        : { kind: 'noop', item_id: item.id, reason: 'direction forbids writing to the system' });
      continue;
    }
    if (remoteChanged && localChanged) {
      if (input.conflict_policy === 'external_wins' && canInbound) {
        actions.push({ kind: 'update_link', item_id: item.id, reason: 'both sides changed; external wins by policy' });
      } else if (input.conflict_policy === 'local_wins' && canOutbound) {
        actions.push({ kind: 'rename_remote', item_id: item.id, reason: 'both sides changed; local wins by policy' });
      } else {
        actions.push({ kind: 'report_conflict', item_id: item.id, reason: 'both sides changed since the last sync' });
      }
      continue;
    }
    if (remoteChanged) {
      actions.push(canInbound
        ? { kind: 'update_link', item_id: item.id, reason: 'remote file changed since the last sync' }
        : { kind: 'noop', item_id: item.id, reason: 'direction forbids writing to the system' });
      continue;
    }
    if (localChanged) {
      actions.push(canOutbound
        ? { kind: 'rename_remote', item_id: item.id, reason: 'system link was renamed since the last sync' }
        : { kind: 'noop', item_id: item.id, reason: 'direction forbids writing to the library' });
      continue;
    }
    actions.push({ kind: 'noop', item_id: item.id, reason: 'both sides match the last sync' });
  }
  if (input.scan_complete) {
    const known = new Set([...stateById.keys(), ...linksByItem.keys()]);
    for (const itemId of known) {
      if (remoteIds.has(itemId)) continue;
      const links = linksByItem.get(itemId) ?? [];
      const decision = links.find((l) => l.entity_type === 'decision');
      if (decision && canOutbound) {
        actions.push({ kind: 'reupload_decision', item_id: itemId, reason: 'decision document vanished from the library' });
      } else if (links.length > 0 && input.delete_propagation && canInbound) {
        actions.push({ kind: 'unlink_deleted', item_id: itemId, reason: 'remote file deleted and delete propagation is on' });
      } else {
        actions.push({ kind: 'report_missing', item_id: itemId, reason: 'linked file is missing from the library scan' });
      }
    }
  }
  return actions;
}

/** Follow @odata.nextLink until exhausted (package 15): no item or page ceiling.
 * A repeated nextLink is a provider loop: stop and report incomplete, never
 * silently truncate a legitimate large library at an arbitrary cap. */
export async function m365CollectPages(
  fetchPage: (path: string) => Promise<Record<string, unknown>>,
  firstPath: string,
): Promise<{ value: unknown[]; complete: boolean; pages: number }> {
  const value: unknown[] = [];
  const seen = new Set<string>();
  let path: string | null = firstPath;
  let pages = 0;
  while (path !== null) {
    if (seen.has(path)) return { value, complete: false, pages };
    seen.add(path);
    const data = await fetchPage(path);
    pages += 1;
    if (Array.isArray(data.value)) value.push(...data.value);
    const next = data['@odata.nextLink'];
    path = typeof next === 'string' && next ? next : null;
  }
  return { value, complete: true, pages };
}

/** Transient Graph statuses worth a bounded retry; auth/not-found/conflict never retry. */
export function m365RetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** Backoff for one retry attempt: Retry-After honoured up to 30s, else 1s/2s/4s exponential. */
export function m365RetryDelayMs(attempt: number, retryAfterSeconds: number | undefined): number {
  if (retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)) {
    return Math.min(Math.max(0, retryAfterSeconds * 1000), 30_000);
  }
  return Math.min(1000 * 2 ** Math.max(0, attempt), 30_000);
}

/** Fingerprint of the connection-defining config (package 15): a successful test is
 * bound to it, and enabling requires a fresh successful test with the same fingerprint. */
export function m365ConfigFingerprint(kind: M365Kind, cfg: M365Config, secret?: M365SecretEnvelope): string {
  // The sealed secret participates only as its SHA-256 inside this fingerprint:
  // rotating client_secret/refresh_token after a passed test invalidates it,
  // and no secret value is ever stored in the test detail.
  const secretHash = createHash('sha256')
    .update(JSON.stringify([secret?.client_secret ?? '', secret?.refresh_token ?? ''])).digest('hex');
  return createHash('sha256').update(JSON.stringify([
    kind, cfg.tenant_id ?? '', cfg.client_id ?? '', cfg.auth_mode, cfg.cloud,
    cfg.site_hostname ?? '', cfg.site_path ?? '', cfg.drive_id ?? '',
    cfg.user_principal_name ?? '', secretHash,
  ])).digest('hex');
}

/** Inbound SharePoint/OneDrive item -> local link target through the admin's
 * custom field mapping (package 15). Invalid entity types fall back to
 * 'document'; templates are length-capped so a mapping cannot forge a huge id. */
export function m365SyncLinkTarget(cfg: M365Config, remote: { id: string; name: string; path: string; drive_id: string | null }):
  { entity_type: string; local_id: string; relation: string; name: string } {
  const map = cfg.sync_field_map ?? {};
  const fill = (tpl: string | undefined, fallback: string): string => {
    if (!tpl) return fallback;
    const out = tpl.replace(/\{(name|path|item_id|drive_id)\}/g, (_m, k: string) =>
      k === 'name' ? remote.name : k === 'path' ? remote.path : k === 'item_id' ? remote.id : (remote.drive_id ?? ''));
    return out.trim() ? out.slice(0, 200) : fallback;
  };
  const entities = ['decision', 'document', 'task', 'record', 'site', 'contractor', 'invoice', 'project', 'register'];
  return {
    entity_type: entities.includes(map.entity_type ?? '') ? (map.entity_type as string) : 'document',
    local_id: fill(map.local_id_template, remote.path),
    relation: (map.relation ?? 'synchronized').slice(0, 60),
    name: fill(map.name_template, remote.name).slice(0, 512),
  };
}
