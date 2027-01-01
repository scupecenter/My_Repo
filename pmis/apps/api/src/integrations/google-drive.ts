/**
 * Google Drive document storage (connectors69 row 40): Drive API v3 as a
 * document-store destination, activation-only from Settings.
 *
 * The admin enters client_id (+ optional folder_id and the document storage
 * destination) in Settings > External integrations, kind `google_drive`, and
 * seals {client_secret, refresh_token} in the one secret envelope. Nothing
 * here reads an environment variable and no host is admin-entered: the token
 * and Drive hosts are fixed Google hosts, called only through the pinned
 * HTTPS transport (resolveWebhookUrl + requestPinnedHttpsBody), redirects
 * never followed.
 *
 * Objects keep their opaque storage key: the encrypted object bytes are
 * uploaded with appProperties.storage_key = <key>, so download/delete find
 * the Drive file by that property and no second mapping table can drift.
 * The bytes on Drive are the same AES-256-GCM ciphertext every other driver
 * stores (ProtectedStorage encrypts before the raw driver sees them).
 */
import { createHash } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

type Json = Record<string, unknown>;

export const GOOGLE_DRIVE_HOSTS = {
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
} as const;

export interface GoogleDriveConfig {
  clientId: string;
  folderId: string | null;
  /** Where new document objects are stored; existing objects keep their envelope driver. */
  destination: 'local_s3' | 'google_drive';
}

export interface GoogleDriveSecret {
  clientSecret: string;
  refreshToken: string;
}

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

export function googleDriveConfig(config: Json): GoogleDriveConfig {
  return {
    clientId: text(config.client_id) ?? '',
    folderId: text(config.folder_id),
    destination: config.document_storage_destination === 'google_drive' ? 'google_drive' : 'local_s3',
  };
}

/** The sealed envelope; a bare/non-JSON secret is refused, never guessed. */
export function parseGoogleDriveSecret(secret: string | null): GoogleDriveSecret {
  if (!secret || !secret.trim().startsWith('{')) return { clientSecret: '', refreshToken: '' };
  let j: Json;
  try {
    j = JSON.parse(secret) as Json;
  } catch (e) {
    // A '{'-led sealed value is an envelope; malformed JSON is surfaced,
    // never read as "no secret sealed".
    throw new Error(`google drive sealed secret envelope is not valid JSON: ${e instanceof Error ? e.message : 'parse failed'}`, { cause: e });
  }
  if (typeof j !== 'object' || j === null || Array.isArray(j)) return { clientSecret: '', refreshToken: '' };
  return {
    clientSecret: text(j.client_secret) ?? '',
    refreshToken: text(j.refresh_token) ?? '',
  };
}

/** What Drive activation still needs; empty means the admin only flips the toggle. */
export function googleDriveMissing(config: Json, secret: string | null): string[] {
  const cfg = googleDriveConfig(config);
  const env = parseGoogleDriveSecret(secret);
  const missing: string[] = [];
  if (!cfg.clientId) missing.push('client_id');
  if (!env.clientSecret) missing.push('client_secret');
  if (!env.refreshToken) missing.push('refresh_token');
  return missing;
}

/** OAuth refresh-token exchange body; secrets travel only to the fixed token host. */
export function googleDriveTokenBody(cfg: GoogleDriveConfig, secret: GoogleDriveSecret): string {
  return new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: cfg.clientId,
    client_secret: secret.clientSecret,
    refresh_token: secret.refreshToken,
  }).toString();
}

const STORAGE_KEY_RE = /^[a-z0-9]+(\/[a-z0-9-]+)+$/;

/** Drive file metadata for one storage object (name is the key, never a user file name). */
export function googleDriveFileMetadata(key: string, cfg: GoogleDriveConfig): Json {
  if (!STORAGE_KEY_RE.test(key)) throw new Error('invalid storage key');
  return {
    name: key.replace(/\//g, '_'),
    mimeType: 'application/octet-stream',
    appProperties: { storage_key: key },
    ...(cfg.folderId ? { parents: [cfg.folderId] } : {}),
  };
}

/** files.list query that finds exactly the object with this storage key. */
export function googleDriveFindUrl(key: string): string {
  if (!STORAGE_KEY_RE.test(key)) throw new Error('invalid storage key');
  const q = `appProperties has { key='storage_key' and value='${key}' } and trashed=false`;
  const params = new URLSearchParams({ q, fields: 'files(id,name,size)', pageSize: '2', spaces: 'drive' });
  return `${GOOGLE_DRIVE_HOSTS.api}/files?${params.toString()}`;
}

export function googleDriveFileUrl(fileId: string, download = false): string {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(fileId)) throw new Error('invalid drive file id');
  return `${GOOGLE_DRIVE_HOSTS.api}/files/${encodeURIComponent(fileId)}${download ? '?alt=media' : ''}`;
}

/** Multipart upload body (metadata + media) for uploadType=multipart. */
export function googleDriveMultipartBody(
  key: string, cfg: GoogleDriveConfig, body: Buffer, boundary: string,
): Buffer {
  const meta = JSON.stringify(googleDriveFileMetadata(key, cfg));
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`
      + `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`, 'utf8'),
    body,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);
}

export interface GoogleDriveFile { id: string; name: string; size: number | null }

export function parseGoogleDriveFiles(payload: unknown): GoogleDriveFile[] {
  const files = (payload as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return [];
  const out: GoogleDriveFile[] = [];
  for (const f of files) {
    if (typeof f !== 'object' || f === null) continue;
    const o = f as Json;
    if (typeof o.id !== 'string' || !o.id) continue;
    out.push({
      id: o.id,
      name: typeof o.name === 'string' ? o.name : '',
      size: typeof o.size === 'string' && /^[0-9]+$/.test(o.size) ? Number(o.size) : null,
    });
  }
  return out;
}

interface DriveResponse { status: number; body: Buffer }

async function driveRequest(
  url: string, method: string, headers: Record<string, string>, body?: Buffer | string,
  maxResponseBytes = 8 * 1024 * 1024,
): Promise<DriveResponse> {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`google drive url refused: ${resolved.error}`);
  const res = await requestPinnedHttpsBody(resolved.target, {
    method, timeoutMs: 60_000, maxResponseBytes,
    headers: { 'user-agent': 'workspace-documents/1.0 (google drive storage)', ...headers },
    ...(body === undefined ? {} : { body }),
  });
  return { status: res.status, body: res.body };
}

function jsonOf(res: DriveResponse): Json | null {
  try {
    const j = JSON.parse(res.body.toString('utf8')) as unknown;
    return typeof j === 'object' && j !== null && !Array.isArray(j) ? j as Json : null;
  } catch {
    return null;
  }
}

/**
 * One Drive connection: refresh-token access token cached until shortly
 * before expiry (keyed by a hash of the sealed parts, so a rotated secret
 * never reuses the old token), upload/download/delete/probe over Drive v3.
 */
export class GoogleDriveClient {
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private tokenKey = '';

  constructor(
    private readonly cfg: GoogleDriveConfig,
    private readonly secret: GoogleDriveSecret,
  ) {}

  private async accessToken(force = false): Promise<string> {
    const key = createHash('sha256')
      .update(`${this.cfg.clientId}\0${this.secret.clientSecret}\0${this.secret.refreshToken}`)
      .digest('hex');
    if (!force && this.token && this.tokenKey === key && Date.now() < this.tokenExpiresAt - 30_000) {
      return this.token;
    }
    if (!this.cfg.clientId || !this.secret.clientSecret || !this.secret.refreshToken) {
      throw new Error('google drive needs client_id and the sealed client_secret + refresh_token');
    }
    const res = await driveRequest(GOOGLE_DRIVE_HOSTS.token, 'POST',
      { 'content-type': 'application/x-www-form-urlencoded' },
      googleDriveTokenBody(this.cfg, this.secret));
    const j = jsonOf(res);
    const token = j && typeof j.access_token === 'string' ? j.access_token : null;
    if (res.status !== 200 || !token) {
      throw new Error(`google drive token endpoint answered ${res.status}`);
    }
    this.token = token;
    this.tokenKey = key;
    this.tokenExpiresAt = Date.now() + Math.max(60, Number(j?.expires_in ?? 3600) || 3600) * 1000;
    return token;
  }

  private async call(
    url: string, method: string, body?: Buffer | string,
    extraHeaders: Record<string, string> = {}, maxResponseBytes?: number,
  ): Promise<DriveResponse> {
    let token = await this.accessToken();
    const headers = () => ({ authorization: `Bearer ${token}`, ...extraHeaders });
    let res = await driveRequest(url, method, headers(), body, maxResponseBytes);
    if (res.status === 401) {
      token = await this.accessToken(true);
      res = await driveRequest(url, method, headers(), body, maxResponseBytes);
    }
    return res;
  }

  /** Connection probe: about.get proves the refresh token and Drive scope. */
  async probe(): Promise<{ ok: boolean; status: number; detail: string }> {
    try {
      const res = await this.call(`${GOOGLE_DRIVE_HOSTS.api}/about?fields=user,storageQuota`, 'GET');
      if (res.status === 200) return { ok: true, status: 200, detail: 'Google Drive accepted the sealed refresh token.' };
      return {
        ok: false, status: res.status,
        detail: res.status === 401 || res.status === 403
          ? 'Google Drive rejected the sealed refresh token. Check the client secret and refresh token, then test again.'
          : `Google Drive answered ${res.status}.`,
      };
    } catch (e) {
      return { ok: false, status: 0, detail: e instanceof Error ? e.message : 'google drive unreachable' };
    }
  }

  async findByKey(key: string): Promise<GoogleDriveFile | null> {
    const res = await this.call(googleDriveFindUrl(key), 'GET');
    if (res.status !== 200) throw new Error(`google drive lookup answered ${res.status}`);
    return parseGoogleDriveFiles(jsonOf(res))[0] ?? null;
  }

  /** Upload one encrypted object; refuses to overwrite an existing key unless replace. */
  async upload(key: string, body: Buffer, replace = false): Promise<GoogleDriveFile> {
    const existing = await this.findByKey(key);
    if (existing && !replace) throw new Error('google drive object already exists for this storage key');
    if (existing && replace) await this.deleteFile(existing.id);
    const boundary = `workspace-drive-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
    const res = await this.call(
      `${GOOGLE_DRIVE_HOSTS.upload}/files?uploadType=multipart&fields=id,name,size`,
      'POST', googleDriveMultipartBody(key, this.cfg, body, boundary),
      { 'content-type': `multipart/related; boundary=${boundary}` });
    const j = jsonOf(res);
    if ((res.status !== 200 && res.status !== 201) || !j || typeof j.id !== 'string') {
      throw new Error(`google drive upload answered ${res.status}`);
    }
    return { id: j.id, name: typeof j.name === 'string' ? j.name : key, size: body.length };
  }

  async download(key: string, maxBytes: number): Promise<Buffer> {
    const file = await this.findByKey(key);
    if (!file) throw new Error('google drive object not found for this storage key');
    const res = await this.call(googleDriveFileUrl(file.id, true), 'GET', undefined, {}, maxBytes);
    if (res.status !== 200) throw new Error(`google drive download answered ${res.status}`);
    return res.body;
  }

  private async deleteFile(fileId: string): Promise<void> {
    const res = await this.call(googleDriveFileUrl(fileId), 'DELETE');
    if (res.status !== 200 && res.status !== 204 && res.status !== 404) {
      throw new Error(`google drive delete answered ${res.status}`);
    }
  }

  /** Delete is idempotent: a missing object is already deleted. */
  async remove(key: string): Promise<void> {
    const file = await this.findByKey(key);
    if (file) await this.deleteFile(file.id);
  }
}
