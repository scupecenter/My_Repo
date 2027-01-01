import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { gated } from '../jobs/job-gate';
import { ExternalIntegrationsService } from './external-integrations.service';
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';
import { m365MobileSummary, m365ReportCenter } from './connector-surfaces';
import {
  M365_KINDS, M365Config, M365Kind, M365SyncLinkRow, M365SyncRemoteItem, M365SyncStateRow,
  m365Config, m365CreateLinkBody, m365DecisionDocument, m365DefaultFolderPath,
  m365DefaultSubfolders, m365DecisionFileName, m365DrivePath, m365Endpoints, m365InviteBody,
  m365GraphUrlAllowed, m365ItemPathRef, m365AuthorizeUrl, m365CodeExchangeBody, m365JoinPath,
  m365CollectPages, m365ConfigFingerprint, m365LibrariesPath, m365RetryDelayMs, m365RetryableStatus, m365TransferUrlAllowed,
  m365MissingConfig, m365SyncLinkTarget, m365SyncPlan, m365TokenRequest, m365ValidFileName, mapM365Item,
  mapM365Library, parseM365Secret,
} from './m365-files-graph';

type Json = Record<string, unknown>;
/** A non-JSON provider body (proxy HTML on a 502) is an empty object, never a
 * SyntaxError whose message could carry a body snippet into a log or response. */
function safeJson(text: string): Json {
  if (!text) return {};
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {};
  } catch { return {}; }
}
const reason = z.string().trim().min(3).max(1000);
const itemId = z.string().trim().min(1).max(512);
const folderPath = z.string().trim().max(500).optional();
const fileName = z.string().trim().min(1).max(255).refine(m365ValidFileName, 'A file name without \\ / : * ? " < > | # %.');

const testBody = z.object({ reason }).strict();
const createFolderBody = z.object({
  name: fileName,
  parent_path: folderPath,
  parent_item_id: itemId.optional(),
  reason,
}).strict();
const uploadBody = z.object({
  name: fileName,
  folder_path: folderPath,
  parent_item_id: itemId.optional(),
  content_base64: z.string().min(1).max(140_000_000),
  content_type: z.string().trim().max(200).optional(),
  conflict_behavior: z.enum(['replace', 'rename', 'fail']).default('replace'),
  entity_type: z.enum(['decision', 'document', 'task', 'record', 'site', 'contractor', 'invoice', 'project', 'register']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  reason,
}).strict();
const copyBody = z.object({
  target_folder_path: folderPath,
  target_parent_item_id: itemId.optional(),
  new_name: fileName.optional(),
  reason,
}).strict();
const patchItemBody = z.object({
  name: fileName.optional(),
  parent_item_id: itemId.optional(),
  reason,
}).strict().refine((b) => b.name !== undefined || b.parent_item_id !== undefined, 'A new name or a target folder is required.');
const deleteBody = z.object({ reason }).strict();
const inviteBody = z.object({
  recipients: z.array(z.string().trim().email().max(320)).min(1).max(50),
  roles: z.array(z.enum(['read', 'write'])).min(1).max(2).default(['read']),
  require_sign_in: z.boolean().default(true),
  send_invitation: z.boolean().default(true),
  message: z.string().trim().max(1000).optional(),
  reason,
}).strict();
const shareLinkBody = z.object({
  type: z.enum(['view', 'edit', 'embed']).optional(),
  scope: z.enum(['anonymous', 'organization', 'users']).optional(),
  password: z.string().min(1).max(200).optional(),
  expiration: z.string().datetime().optional(),
  reason,
}).strict();
const linkBody = z.object({
  entity_type: z.enum(['decision', 'document', 'task', 'record', 'site', 'contractor', 'invoice', 'project', 'register']),
  local_id: z.string().trim().min(1).max(200),
  item_id: itemId,
  relation: z.string().trim().min(1).max(60).default('document'),
  reason,
}).strict();
const decisionLinkBody = z.object({ file_name: fileName.optional(), reason }).strict();
const queueBody = z.object({ reason }).strict();
const defaultFolderBody = z.object({
  entity_type: z.enum(['project', 'record', 'register', 'decision', 'document', 'task', 'site', 'contractor', 'invoice']),
  local_id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200).optional(),
  register: z.string().trim().min(1).max(200).optional(),
  reason,
}).strict();
const syncBody = z.object({ dry_run: z.boolean().default(false), reason }).strict();
const roundtripBody = z.object({
  folder_path: folderPath,
  keep_file: z.boolean().default(false),
  reason,
}).strict();
const oauthStartBody = z.object({ reason }).strict();
const oauthCallbackBody = z.object({
  code: z.string().trim().min(1).max(4000),
  state: z.string().trim().min(16).max(200),
  reason,
}).strict();

const GRAPH_TIMEOUT_MS = 30_000;
const SMALL_UPLOAD_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 5 * 1024 * 1024; // multiple of 320 KiB, as Graph upload sessions require

interface TokenCache { token: string; expiresAt: number; fingerprint: string }

/**
 * SharePoint / OneDrive (migration 99966) on the external-integrations framework (4296):
 * off by default, a System Admin enters tenant/client/site-or-drive/root-folder/sharing
 * settings plus the encrypted secret envelope and flips the toggle — activation only.
 * OAuth is Microsoft Graph (client-credentials app-only, or delegated refresh token);
 * files, folders, copy/move/rename/delete, permissions, sharing links and the
 * decision-document link all run through Graph and are recorded in m365_file_events /
 * m365_file_links through the audited database doors (RLS-closed tables).
 */
@Injectable()
export class M365FilesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('m365-files');
  private readonly tokens = new Map<M365Kind, TokenCache>();
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private readonly lastSyncAt = new Map<M365Kind, number>();

  constructor(
    private readonly ext: ExternalIntegrationsService,
    private readonly doorSvc: DbDoorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Automatic decision queue: after activation the scheduled pass uploads and links new
   *  decisions with no manual step (job m365_files, seeded on; kind toggle is the switch). */
  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void gated(this.doorSvc.database(), 'm365_files', () => this.scheduledQueuePass()), 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async scheduledQueuePass(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const kind of M365_KINDS) {
        try {
          await this.processQueueInternal(kind, 'Scheduled decision document pass.', true);
        } catch {
          // Off or incompletely configured kinds queue nothing and stay silent here;
          // the Settings test button surfaces the exact missing value to the admin.
        }
        try {
          await this.scheduledSyncPass(kind);
        } catch {
          // Same silence rule as the queue: an off or incomplete kind syncs nothing.
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** Two-way sync on the admin interval (Settings), as the signed m365_files job. */
  private async scheduledSyncPass(kind: M365Kind): Promise<void> {
    const ctx = await this.context(kind, true);
    if (!ctx.cfg.sync_enabled) return;
    const intervalMs = (ctx.cfg.sync_interval_minutes ?? 60) * 60_000;
    if (Date.now() - (this.lastSyncAt.get(kind) ?? 0) < intervalMs) return;
    this.lastSyncAt.set(kind, Date.now());
    await this.synchronizeInternal(kind, false, 'Scheduled two-way synchronization.', true);
  }

  private kind(raw: string): M365Kind {
    if (!(M365_KINDS as readonly string[]).includes(raw)) throw problems.notFound();
    return raw as M365Kind;
  }

  private async context(rawKind: string, viaJob = false, allowOff = false): Promise<{ kind: M365Kind; cfg: M365Config; secret: ReturnType<typeof parseM365Secret> }> {
    const kind = this.kind(rawKind);
    const s = viaJob
      ? await this.ext.integrationSettingForJob(kind, 'm365_files')
      : await this.ext.integrationSetting(kind);
    if (!s.enabled && !allowOff) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: `${kind === 'sharepoint' ? 'SharePoint' : 'OneDrive'} is off. A System Admin enables it in Settings first.`,
      });
    }
    const cfg = m365Config(s.config);
    const secret = parseM365Secret(s.secret);
    const missing = m365MissingConfig(kind, cfg, secret);
    if (missing.length > 0) {
      throw problems.validation(missing.map((m) => ({
        path: `/config/${m}`, code: 'invalid',
        message: `Enter ${m} in Settings before using this integration.`,
      })));
    }
    return { kind, cfg, secret };
  }

  /** Every Microsoft call through pinned-https (package 15): the host is resolved once,
   * every address validated public, redirects never followed, body capped. */
  private async pinnedFetch(url: string, init: {
    method: string; headers: Record<string, string>; body?: string | Buffer;
  }): Promise<{ status: number; ok: boolean; text: string; body: Buffer; headers: Record<string, string> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      throw new ProblemException(502, 'service_unavailable', { detail: 'The Microsoft endpoint was refused.' });
    }
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method, headers: init.headers, body: init.body,
      timeoutMs: GRAPH_TIMEOUT_MS, maxResponseBytes: 16 * 1024 * 1024,
    });
    return { status: res.status, ok: res.status >= 200 && res.status < 300,
      text: res.body.toString('utf8'), body: res.body, headers: res.headers };
  }

  private async accessToken(kind: M365Kind, cfg: M365Config, secret: ReturnType<typeof parseM365Secret>): Promise<string> {
    const fingerprint = m365ConfigFingerprint(kind, cfg, secret);
    const cached = this.tokens.get(kind);
    if (cached && cached.fingerprint === fingerprint && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const { url, body } = m365TokenRequest(cfg, secret);
    let res: Awaited<ReturnType<M365FilesService['pinnedFetch']>>;
    try {
      res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(502, 'service_unavailable', { detail: 'Microsoft sign-in could not be reached.' });
    }
    const data = safeJson(res.text);
    if (!res.ok || typeof data.access_token !== 'string') {
      const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
      throw new ProblemException(502, 'service_unavailable', {
        detail: `Microsoft sign-in refused the configured credentials (${code}). Check tenant, client and secret in Settings.`,
      });
    }
    const ttl = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    this.tokens.set(kind, { token: data.access_token, expiresAt: Date.now() + ttl * 1000, fingerprint });
    return data.access_token;
  }

  /** One Graph call; a non-2xx becomes a 502 problem carrying Graph's error code, never the secret. */
  private async graph(
    ctx: { kind: M365Kind; cfg: M365Config; secret: ReturnType<typeof parseM365Secret> },
    method: string,
    path: string,
    init: { json?: unknown; raw?: Buffer; contentType?: string } = {},
  ): Promise<{ status: number; data: Json; location: string | null }> {
    // An absolute URL here came from Graph itself (the copy-monitor Location).
    // The bearer token goes only to the exact Graph host of the configured
    // cloud; any other host is refused before a token is even fetched, so a
    // spoofed Location can never collect the token or steer the server (SSRF).
    const url = path.startsWith('https://') ? path : `${m365Endpoints(ctx.cfg.cloud).graphBase}${path}`;
    if (!m365GraphUrlAllowed(url, ctx.cfg.cloud)) {
      throw new ProblemException(502, 'service_unavailable', {
        detail: 'Microsoft Graph returned a URL on an unexpected host; it was refused.',
      });
    }
    const token = await this.accessToken(ctx.kind, ctx.cfg, ctx.secret);
    // Bounded retry with backoff for transient Graph failures (package 15);
    // a non-idempotent POST retries only on 429 (not yet processed).
    let lastError: ProblemException | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let res: Awaited<ReturnType<M365FilesService['pinnedFetch']>>;
      try {
        res = await this.pinnedFetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(init.contentType ? { 'Content-Type': init.contentType } : {}),
          },
          body: init.json !== undefined ? JSON.stringify(init.json) : init.raw,
        });
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        lastError = new ProblemException(502, 'service_unavailable', { detail: 'Microsoft Graph could not be reached.' });
        if (attempt < 2 && method !== 'POST') {
          await new Promise((r) => setTimeout(r, m365RetryDelayMs(attempt, undefined)));
          continue;
        }
        throw lastError;
      }
      const data = safeJson(res.text);
      if (res.ok) return { status: res.status, data, location: res.headers.location ?? null };
      const err = (data.error as Json | undefined) ?? {};
      const code = typeof err.code === 'string' ? err.code : `http_${res.status}`;
      lastError = new ProblemException(502, 'service_unavailable', {
        detail: `Microsoft Graph refused the request (${code}).`,
      });
      const retryable = m365RetryableStatus(res.status) && (method !== 'POST' || res.status === 429);
      if (!retryable || attempt === 2) throw lastError;
      const retryAfter = res.headers['retry-after'];
      await new Promise((r) => setTimeout(r, m365RetryDelayMs(attempt,
        retryAfter && /^[0-9]{1,7}$/.test(retryAfter) ? Number(retryAfter) : undefined)));
    }
    throw lastError ?? new ProblemException(502, 'service_unavailable', { detail: 'Microsoft Graph could not be reached.' });
  }

  private door(viaJob: boolean, sql: Prisma.Sql): Promise<Json> {
    return viaJob ? this.ext.integrationDoorJob(sql, 'm365_files') : this.ext.integrationDoor(sql);
  }

  private async record(kind: M365Kind, operation: string, status: 'ok' | 'failed',
    itemIdValue: string | null, driveId: string | null, detail: Json, error: string | null,
    viaJob = false): Promise<void> {
    // Recording never masks the operation result; the door itself enforces the write right.
    await this.door(viaJob, Prisma.sql`SELECT m365_file_event_record(${JSON.stringify({
      kind, operation, status, item_id: itemIdValue, drive_id: driveId, detail, error,
    })}::jsonb) AS r`).catch(() => undefined);
  }

  private drive(ctx: { kind: M365Kind; cfg: M365Config }): string {
    return m365DrivePath(ctx.kind, ctx.cfg);
  }

  private rootPath(cfg: M365Config, sub?: string): string {
    return m365JoinPath(cfg.root_folder, sub ?? '').replace(/\/$/, '');
  }

  // ---- Connection test (admin): proves tenant/client/secret/site-or-drive in one call ----
  async testConnection(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(testBody, raw);
    const kind = this.kind(rawKind);
    try {
      const ctx = await this.context(rawKind, false, true);
      const { data } = await this.graph(ctx, 'GET', `${this.drive(ctx)}?$select=id,driveType,owner,quota`);
      const detail = {
        drive_id: typeof data.id === 'string' ? data.id : null,
        drive_type: typeof data.driveType === 'string' ? data.driveType : null,
        auth_mode: ctx.cfg.auth_mode,
        cloud: ctx.cfg.cloud,
        fingerprint: m365ConfigFingerprint(ctx.kind, ctx.cfg, ctx.secret),
      };
      return this.ext.integrationDoor(Prisma.sql`SELECT m365_connection_test_record(
        ${kind}::text, true, ${JSON.stringify(detail)}::jsonb, ${b.reason}::text) AS r`);
    } catch (e) {
      const detail = e instanceof ProblemException ? e.opts.detail ?? e.message : 'connection test failed';
      await this.ext.integrationDoor(Prisma.sql`SELECT m365_connection_test_record(
        ${kind}::text, false, ${JSON.stringify({ error: detail })}::jsonb, ${b.reason}::text) AS r`)
        .catch(() => undefined);
      throw e;
    }
  }

  async connectionStatus(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(Prisma.sql`SELECT m365_connection_status_json(${kind}::text) AS r`);
  }

  // ---- Files and folders ----
  async listItems(rawKind: string, path: string | undefined, parentItemId: string | undefined): Promise<Json> {
    const ctx = await this.context(rawKind);
    const base = parentItemId
      ? `${this.drive(ctx)}/items/${encodeURIComponent(parentItemId)}`
      : `${this.drive(ctx)}${m365ItemPathRef(path ?? this.rootPath(ctx.cfg))}`;
    const collected = await m365CollectPages(
      async (pagePath) => (await this.graph(ctx, 'GET', pagePath)).data,
      `${base}/children?$top=200&$select=id,name,size,webUrl,file,folder,createdDateTime,lastModifiedDateTime,parentReference`);
    const items = (collected.value as Json[]).map(mapM365Item);
    return { kind: ctx.kind, path: path ?? this.rootPath(ctx.cfg), items, complete: collected.complete };
  }

  async getItem(rawKind: string, rawItemId: string): Promise<Json> {
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const { data } = await this.graph(ctx, 'GET', `${this.drive(ctx)}/items/${encodeURIComponent(id)}`);
    return { kind: ctx.kind, item: mapM365Item(data) };
  }

  async createFolder(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(createFolderBody, raw);
    const ctx = await this.context(rawKind);
    const base = b.parent_item_id
      ? `${this.drive(ctx)}/items/${encodeURIComponent(b.parent_item_id)}`
      : `${this.drive(ctx)}${m365ItemPathRef(b.parent_path ?? this.rootPath(ctx.cfg))}`;
    const { data } = await this.graph(ctx, 'POST', `${base}/children`, {
      json: { name: b.name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' },
    });
    const item = mapM365Item(data);
    await this.record(ctx.kind, 'folder_create', 'ok', item.id, item.drive_id, { name: item.name }, null);
    return { kind: ctx.kind, item };
  }

  private async uploadBytes(
    ctx: { kind: M365Kind; cfg: M365Config; secret: ReturnType<typeof parseM365Secret> },
    folderPathValue: string | undefined,
    parentItemId: string | undefined,
    name: string,
    bytes: Buffer,
    contentType: string,
    conflict: string,
  ): Promise<ReturnType<typeof mapM365Item>> {
    const target = parentItemId
      ? `${this.drive(ctx)}/items/${encodeURIComponent(parentItemId)}:/${encodeURIComponent(name)}:`
      : `${this.drive(ctx)}${m365ItemPathRef(m365JoinPath(folderPathValue ?? this.rootPath(ctx.cfg), name))}`;
    if (bytes.length <= SMALL_UPLOAD_BYTES) {
      const { data } = await this.graph(ctx, 'PUT',
        `${target}/content?@microsoft.graph.conflictBehavior=${conflict}`,
        { raw: bytes, contentType });
      return mapM365Item(data);
    }
    const session = await this.graph(ctx, 'POST', `${target}/createUploadSession`, {
      json: { item: { '@microsoft.graph.conflictBehavior': conflict, name } },
    });
    const uploadUrl = typeof session.data.uploadUrl === 'string' ? session.data.uploadUrl : '';
    // Pre-authenticated, but still a server-side fetch of file bytes: only a
    // real SharePoint/OneDrive host may receive the chunks (SSRF allowlist).
    if (!m365TransferUrlAllowed(uploadUrl)) {
      throw new ProblemException(502, 'service_unavailable', { detail: 'Microsoft Graph returned no upload session on a Microsoft host.' });
    }
    let last: Json = {};
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, Math.min(offset + CHUNK_BYTES, bytes.length));
      let res: Awaited<ReturnType<M365FilesService['pinnedFetch']>>;
      try {
        res = await this.pinnedFetch(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Length': String(chunk.length),
            'Content-Range': `bytes ${offset}-${offset + chunk.length - 1}/${bytes.length}`,
          },
          body: chunk,
        });
      } catch (e) {
        if (e instanceof ProblemException && e.opts.detail?.includes('refused')) throw e;
        throw new ProblemException(502, 'service_unavailable', { detail: 'The upload to Microsoft Graph failed.' });
      }
      last = safeJson(res.text);
      if (!res.ok && res.status !== 202) {
        throw new ProblemException(502, 'service_unavailable', { detail: `Microsoft Graph refused an upload chunk (http_${res.status}).` });
      }
    }
    return mapM365Item(last);
  }

  async upload(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(uploadBody, raw);
    const ctx = await this.context(rawKind);
    const bytes = Buffer.from(b.content_base64, 'base64');
    const maxBytes = (ctx.cfg.max_upload_mb ?? 25) * 1024 * 1024;
    if (bytes.length === 0 || bytes.length > maxBytes) {
      throw problems.validation([{ path: '/content_base64', code: 'invalid',
        message: `The file must be between 1 byte and ${ctx.cfg.max_upload_mb ?? 25} MB (Settings limit).` }]);
    }
    const item = await this.uploadBytes(ctx, b.folder_path, b.parent_item_id, b.name, bytes,
      b.content_type ?? 'application/octet-stream', b.conflict_behavior);
    await this.record(ctx.kind, 'upload', 'ok', item.id, item.drive_id,
      { name: item.name, size: bytes.length }, null);
    let link: Json | null = null;
    if (b.entity_type && b.local_id) {
      link = await this.saveLinkRow(ctx.kind, b.entity_type, b.local_id, item, 'document', b.reason);
    }
    return { kind: ctx.kind, item, link };
  }

  async download(rawKind: string, rawItemId: string): Promise<Json> {
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const { data } = await this.graph(ctx, 'GET',
      `${this.drive(ctx)}/items/${encodeURIComponent(id)}?$select=id,name,size,webUrl,file,parentReference`);
    const item = mapM365Item(data);
    if (item.is_folder || !item.download_url) {
      throw problems.validation([{ path: '/item_id', code: 'invalid', message: 'Only a file can be downloaded.' }]);
    }
    await this.record(ctx.kind, 'download', 'ok', item.id, item.drive_id, { name: item.name }, null);
    return { kind: ctx.kind, item, download_url: item.download_url };
  }

  async copyItem(rawKind: string, rawItemId: string, raw: unknown): Promise<Json> {
    const b = parse(copyBody, raw);
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    let targetParentId = b.target_parent_item_id;
    if (!targetParentId) {
      const folder = await this.graph(ctx, 'GET',
        `${this.drive(ctx)}${m365ItemPathRef(b.target_folder_path ?? this.rootPath(ctx.cfg))}?$select=id`);
      targetParentId = typeof folder.data.id === 'string' ? folder.data.id : undefined;
    }
    if (!targetParentId) {
      throw problems.validation([{ path: '/target_folder_path', code: 'invalid', message: 'The target folder was not found.' }]);
    }
    const { location } = await this.graph(ctx, 'POST',
      `${this.drive(ctx)}/items/${encodeURIComponent(id)}/copy`,
      { json: { parentReference: { id: targetParentId }, ...(b.new_name ? { name: b.new_name } : {}) } });
    // Graph copy is asynchronous: poll the monitor URL until it completes or times out.
    let copied: ReturnType<typeof mapM365Item> | null = null;
    let status = 'in_progress';
    // The monitor Location is Graph-supplied: poll it (with the token) only on
    // the configured Graph host, and never hand an unchecked URL to the client.
    const monitorUrl = location && m365GraphUrlAllowed(location, ctx.cfg.cloud) ? location : null;
    if (monitorUrl) {
      for (let attempt = 0; attempt < 20 && status === 'in_progress'; attempt += 1) {
        await new Promise((r) => setTimeout(r, 1000));
        const mon = await this.graph(ctx, 'GET', monitorUrl).catch((err) => { console.warn('m365-files.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; });
        if (!mon) break;
        status = typeof mon.data.status === 'string' ? mon.data.status : status;
        if (status === 'completed' && typeof mon.data.resourceId === 'string') {
          const got = await this.graph(ctx, 'GET', `${this.drive(ctx)}/items/${encodeURIComponent(mon.data.resourceId)}`);
          copied = mapM365Item(got.data);
        }
        if (status === 'failed') {
          throw new ProblemException(502, 'service_unavailable', { detail: 'Microsoft Graph reported the copy failed.' });
        }
      }
    }
    await this.record(ctx.kind, 'copy', 'ok', copied?.id ?? id, copied?.drive_id ?? null,
      { source_item_id: id, status }, null);
    return { kind: ctx.kind, status, item: copied, monitor_url: monitorUrl };
  }

  async patchItem(rawKind: string, rawItemId: string, raw: unknown): Promise<Json> {
    const b = parse(patchItemBody, raw);
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const { data } = await this.graph(ctx, 'PATCH', `${this.drive(ctx)}/items/${encodeURIComponent(id)}`, {
      json: {
        ...(b.name ? { name: b.name } : {}),
        ...(b.parent_item_id ? { parentReference: { id: b.parent_item_id } } : {}),
      },
    });
    const item = mapM365Item(data);
    await this.record(ctx.kind, b.parent_item_id ? 'move' : 'rename', 'ok', item.id, item.drive_id,
      { name: item.name }, null);
    return { kind: ctx.kind, item };
  }

  async deleteItem(rawKind: string, rawItemId: string, raw: unknown): Promise<Json> {
    parse(deleteBody, raw ?? {});
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    await this.graph(ctx, 'DELETE', `${this.drive(ctx)}/items/${encodeURIComponent(id)}`);
    await this.record(ctx.kind, 'delete', 'ok', id, null, {}, null);
    return { kind: ctx.kind, deleted: true, item_id: id };
  }

  // ---- Permissions and sharing ----
  async listPermissions(rawKind: string, rawItemId: string): Promise<Json> {
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const collected = await m365CollectPages(
      async (pagePath) => (await this.graph(ctx, 'GET', pagePath)).data,
      `${this.drive(ctx)}/items/${encodeURIComponent(id)}/permissions?$top=200`);
    return { kind: ctx.kind, items: collected.value, complete: collected.complete };
  }

  async invite(rawKind: string, rawItemId: string, raw: unknown): Promise<Json> {
    const b = parse(inviteBody, raw);
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const { data } = await this.graph(ctx, 'POST', `${this.drive(ctx)}/items/${encodeURIComponent(id)}/invite`,
      { json: m365InviteBody(b) });
    await this.record(ctx.kind, 'invite', 'ok', id, null,
      { recipients: b.recipients.length, roles: b.roles }, null);
    return { kind: ctx.kind, items: Array.isArray(data.value) ? data.value : [] };
  }

  async shareLink(rawKind: string, rawItemId: string, raw: unknown): Promise<Json> {
    const b = parse(shareLinkBody, raw);
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const { data } = await this.graph(ctx, 'POST', `${this.drive(ctx)}/items/${encodeURIComponent(id)}/createLink`, {
      json: m365CreateLinkBody({
        type: b.type ?? ctx.cfg.sharing_type ?? 'view',
        scope: b.scope ?? ctx.cfg.sharing_scope ?? 'organization',
        password: b.password, expiration: b.expiration,
      }),
    });
    const link = (data.link as Json | undefined) ?? {};
    await this.record(ctx.kind, 'share_link', 'ok', id, null,
      { type: link.type ?? null, scope: link.scope ?? null }, null);
    return { kind: ctx.kind, permission_id: data.id ?? null, link };
  }

  async deletePermission(rawKind: string, rawItemId: string, rawPermissionId: string, raw: unknown): Promise<Json> {
    parse(deleteBody, raw ?? {});
    const ctx = await this.context(rawKind);
    const id = parse(itemId, rawItemId);
    const permissionId = parse(itemId, rawPermissionId);
    await this.graph(ctx, 'DELETE',
      `${this.drive(ctx)}/items/${encodeURIComponent(id)}/permissions/${encodeURIComponent(permissionId)}`);
    await this.record(ctx.kind, 'permission_delete', 'ok', id, null, { permission_id: permissionId }, null);
    return { kind: ctx.kind, deleted: true, permission_id: permissionId };
  }

  // ---- Links to system records, including the decision document ----
  private async saveLinkRow(kind: M365Kind, entityType: string, localId: string,
    item: ReturnType<typeof mapM365Item>, relation: string, reasonText: string, viaJob = false): Promise<Json> {
    return this.door(viaJob, Prisma.sql`SELECT m365_file_link_save(${JSON.stringify({
      kind, entity_type: entityType, local_id: localId, item_id: item.id,
      drive_id: item.drive_id, name: item.name, web_url: item.web_url, relation,
    })}::jsonb, ${reasonText}::text) AS r`);
  }

  async listLinks(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(Prisma.sql`SELECT m365_file_links_json(${kind}::text) AS r`);
  }

  async linkItem(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(linkBody, raw);
    const ctx = await this.context(rawKind);
    const { data } = await this.graph(ctx, 'GET', `${this.drive(ctx)}/items/${encodeURIComponent(b.item_id)}`);
    const item = mapM365Item(data);
    const link = await this.saveLinkRow(ctx.kind, b.entity_type, b.local_id, item, b.relation, b.reason);
    await this.record(ctx.kind, 'link', 'ok', item.id, item.drive_id,
      { entity_type: b.entity_type, local_id: b.local_id }, null);
    return { kind: ctx.kind, item, link };
  }

  async unlink(rawKind: string, rawLinkId: string, raw: unknown): Promise<Json> {
    const b = parse(deleteBody, raw ?? {});
    const kind = this.kind(rawKind);
    parse(z.string().uuid(), rawLinkId);
    return this.ext.integrationDoor(Prisma.sql`SELECT m365_file_link_delete(
      ${kind}::text, ${rawLinkId}::uuid, ${b.reason}::text) AS r`);
  }

  /** Uploads the decision as a document into the configured decision folder and links it to the decision. */
  async linkDecisionDocument(rawKind: string, rawDecisionId: string, raw: unknown, viaJob = false): Promise<Json> {
    const b = parse(decisionLinkBody, raw);
    const ctx = await this.context(rawKind, viaJob);
    parse(z.string().uuid(), rawDecisionId);
    const decision = await this.door(viaJob,
      Prisma.sql`SELECT m365_decision_get(${rawDecisionId}::uuid) AS r`);
    const name = m365DecisionFileName(rawDecisionId, b.file_name);
    const bytes = Buffer.from(m365DecisionDocument({
      decision_id: rawDecisionId,
      meeting_id: String(decision.meeting_id ?? ''),
      body: String(decision.body ?? ''),
      created_at: typeof decision.created_at === 'string' ? decision.created_at : null,
    }), 'utf8');
    const folder = m365JoinPath(ctx.cfg.root_folder, ctx.cfg.decision_folder ?? 'decisions');
    const item = await this.uploadBytes(ctx, folder, undefined, name, bytes, 'text/plain; charset=utf-8', 'replace');
    const link = await this.saveLinkRow(ctx.kind, 'decision', rawDecisionId, item, 'decision_document', b.reason, viaJob);
    await this.record(ctx.kind, 'decision_link', 'ok', item.id, item.drive_id,
      { decision_id: rawDecisionId, name }, null, viaJob);
    return { kind: ctx.kind, item, link };
  }

  /**
   * Processes the decision queue filled by the database trigger on connect_meeting_decisions
   * (only for kinds the admin enabled with auto_link_on_decision). Each queued decision becomes
   * a document in the decision folder, linked back to the decision; failures stay visible.
   */
  async processDecisionQueue(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(queueBody, raw);
    return this.processQueueInternal(this.kind(rawKind), b.reason, false);
  }

  private async processQueueInternal(kind: M365Kind, reasonText: string, viaJob: boolean): Promise<Json> {
    const ctx = await this.context(kind, viaJob);
    const queued = await this.door(viaJob,
      Prisma.sql`SELECT m365_decision_queue_json(${ctx.kind}::text) AS r`);
    const items = (Array.isArray(queued.items) ? queued.items : []) as Json[];
    let done = 0;
    let failed = 0;
    for (const q of items) {
      try {
        const result = await this.linkDecisionDocument(ctx.kind, String(q.decision_id), { reason: reasonText }, viaJob);
        const link = (result.link as Json | undefined) ?? {};
        await this.door(viaJob, Prisma.sql`SELECT m365_decision_queue_mark(
          ${String(q.id)}::uuid, 'done', ${'Decision document uploaded and linked.'}::text,
          ${typeof link.id === 'string' ? link.id : null}::uuid) AS r`);
        done += 1;
      } catch (e) {
        failed += 1;
        const note = e instanceof Error ? e.message.slice(0, 500) : 'failed';
        await this.door(viaJob, Prisma.sql`SELECT m365_decision_queue_mark(
          ${String(q.id)}::uuid, 'failed', ${note}::text, NULL) AS r`).catch(() => undefined);
      }
    }
    return { kind: ctx.kind, queued: items.length, done, failed };
  }

  // ---- Interactive OAuth (delegated): admin connects once, refresh token stored encrypted ----
  async oauthStart(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(oauthStartBody, raw);
    const kind = this.kind(rawKind);
    const s = await this.ext.integrationSetting(kind);
    const cfg = m365Config(s.config);
    const missing = [
      ...(!cfg.tenant_id ? ['tenant_id'] : []),
      ...(!cfg.client_id ? ['client_id'] : []),
      ...(!cfg.oauth_redirect_uri ? ['oauth_redirect_uri'] : []),
    ];
    if (missing.length > 0) {
      throw problems.validation(missing.map((m) => ({
        path: `/config/${m}`, code: 'invalid', message: `Enter ${m} in Settings before connecting.`,
      })));
    }
    const state = randomBytes(32).toString('base64url');
    const stateHash = createHash('sha256').update(state).digest('hex');
    await this.ext.integrationDoor(Prisma.sql`SELECT m365_oauth_state_create(
      ${kind}::text, ${stateHash}::text, ${b.reason}::text) AS r`);
    return { kind, authorize_url: m365AuthorizeUrl(cfg, state) };
  }

  async oauthCallback(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(oauthCallbackBody, raw);
    const kind = this.kind(rawKind);
    const stateHash = createHash('sha256').update(b.state).digest('hex');
    await this.ext.integrationDoor(Prisma.sql`SELECT m365_oauth_state_consume(
      ${kind}::text, ${stateHash}::text) AS r`);
    const s = await this.ext.integrationSetting(kind);
    const cfg = m365Config(s.config);
    const secret = parseM365Secret(s.secret);
    const ep = m365Endpoints(cfg.cloud);
    let res: Awaited<ReturnType<M365FilesService['pinnedFetch']>>;
    try {
      res = await this.pinnedFetch(`https://${ep.authority}/${encodeURIComponent(cfg.tenant_id ?? '')}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: m365CodeExchangeBody(cfg, secret, b.code),
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(502, 'service_unavailable', { detail: 'Microsoft sign-in could not be reached.' });
    }
    const data = safeJson(res.text);
    if (!res.ok || typeof data.refresh_token !== 'string') {
      const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
      throw new ProblemException(502, 'service_unavailable', {
        detail: `Microsoft refused the authorization code (${code}). Start the connection again.`,
      });
    }
    const envelope = JSON.stringify({
      ...(secret.client_secret ? { client_secret: secret.client_secret } : {}),
      refresh_token: data.refresh_token,
    });
    await this.ext.saveSetting(kind, {
      enabled: s.enabled,
      config: { ...s.config, auth_mode: 'delegated_refresh' },
      secret: envelope,
      clear_secret: false,
      reason: b.reason,
    });
    this.tokens.delete(kind);
    return { kind, connected: true, auth_mode: 'delegated_refresh' };
  }


  // ---- Libraries, default folders, two-way synchronization, round-trip test (point 22) ----

  /** Document libraries of the configured site/owner, for the admin to pick one in Settings. */
  async listLibraries(rawKind: string): Promise<Json> {
    const ctx = await this.context(rawKind);
    if (ctx.kind === 'sharepoint' && !ctx.cfg.site_hostname) {
      throw problems.validation([{ path: '/config/site_hostname', code: 'invalid',
        message: 'Enter site_hostname and site_path in Settings before listing libraries.' }]);
    }
    const collected = await m365CollectPages(
      async (pagePath) => (await this.graph(ctx, 'GET', pagePath)).data,
      m365LibrariesPath(ctx.kind, ctx.cfg));
    const items = (collected.value as Json[])
      .map((raw) => mapM365Library(raw, ctx.cfg.drive_id));
    return { kind: ctx.kind, selected_drive_id: ctx.cfg.drive_id ?? null, items };
  }

  /** Creates every missing segment of a folder path; existing segments are kept, never renamed. */
  private async ensureFolderChain(
    ctx: { kind: M365Kind; cfg: M365Config; secret: ReturnType<typeof parseM365Secret> },
    path: string,
  ): Promise<{ item: ReturnType<typeof mapM365Item>; created: string[]; existing: string[] }> {
    const segments = path.split('/').map((x) => x.trim()).filter(Boolean);
    const created: string[] = [];
    const existing: string[] = [];
    let current = '';
    let item: ReturnType<typeof mapM365Item> | null = null;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] as string;
      current = current ? `${current}/${segment}` : segment;
      try {
        const { data } = await this.graph(ctx, 'GET',
          `${this.drive(ctx)}${m365ItemPathRef(current)}?$select=id,name,webUrl,folder,parentReference`);
        item = mapM365Item(data);
        existing.push(current);
      } catch (e) {
        const detail = e instanceof ProblemException ? String(e.opts.detail ?? '') : '';
        if (!detail.includes('itemNotFound') && !detail.includes('http_404')) throw e;
        const parentPath = segments.slice(0, index).join('/');
        const base = `${this.drive(ctx)}${m365ItemPathRef(parentPath)}`;
        const { data } = await this.graph(ctx, 'POST', `${base}/children`, {
          json: { name: segment, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
        });
        item = mapM365Item(data);
        created.push(current);
      }
    }
    if (!item) {
      throw problems.validation([{ path: '/path', code: 'invalid', message: 'A folder path is required.' }]);
    }
    return { item, created, existing };
  }

  /**
   * The default folder handler: one project/record/register gets its folder chain from the
   * Settings template, the standard subfolders inside it, and a link back to the entity.
   * Idempotent: running it again creates nothing and returns the same folder.
   */
  async provisionDefaultFolders(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(defaultFolderBody, raw);
    const ctx = await this.context(rawKind);
    const path = m365DefaultFolderPath(ctx.cfg, b);
    const main = await this.ensureFolderChain(ctx, path);
    const subfolders: { path: string; created: boolean }[] = [];
    for (const sub of m365DefaultSubfolders(ctx.cfg)) {
      const subPath = `${path}/${sub}`;
      const made = await this.ensureFolderChain(ctx, subPath);
      subfolders.push({ path: subPath, created: made.created.includes(subPath) });
    }
    const link = await this.saveLinkRow(ctx.kind, b.entity_type, b.local_id, main.item,
      'default_folder', b.reason);
    await this.record(ctx.kind, 'default_folder', 'ok', main.item.id, main.item.drive_id,
      { entity_type: b.entity_type, local_id: b.local_id, path, created: main.created.length }, null);
    return {
      kind: ctx.kind, path, item: main.item, link,
      created: main.created, existing: main.existing, subfolders,
    };
  }

  /** Complete breadth-first scan of the sync folder, no item ceiling (package 15);
   * only a provider nextLink loop marks the scan incomplete, and an incomplete
   * scan never proves a deletion. */
  private async scanRemote(
    ctx: { kind: M365Kind; cfg: M365Config; secret: ReturnType<typeof parseM365Secret> },
  ): Promise<{ items: M365SyncRemoteItem[]; complete: boolean; root: string }> {
    const root = m365JoinPath(ctx.cfg.sync_folder ?? ctx.cfg.root_folder, '').replace(/\/$/, '');
    const items: M365SyncRemoteItem[] = [];
    const queue: string[] = [root];
    const visited = new Set<string>();
    let complete = true;
    while (queue.length > 0) {
      const folder = queue.shift() as string;
      if (visited.has(folder)) { complete = false; continue; }
      visited.add(folder);
      const collected = await m365CollectPages(
        async (pagePath) => (await this.graph(ctx, 'GET', pagePath)).data,
        `${this.drive(ctx)}${m365ItemPathRef(folder)}/children?$top=200&$select=id,name,size,webUrl,file,folder,eTag,lastModifiedDateTime,parentReference`);
      const children = collected.value as Json[];
      if (!collected.complete) complete = false;
      for (const raw of children) {
        const item = mapM365Item(raw);
        const childPath = folder ? `${folder}/${item.name}` : item.name;
        if (item.is_folder) {
          queue.push(childPath);
          continue;
        }
        items.push({
          id: item.id, name: item.name, path: childPath, size: item.size,
          modified_at: item.modified_at,
          etag: typeof raw.eTag === 'string' ? raw.eTag : null,
          web_url: item.web_url, drive_id: item.drive_id,
        });
      }
    }
    return { items, complete, root };
  }

  async synchronize(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(syncBody, raw);
    return this.synchronizeInternal(this.kind(rawKind), b.dry_run, b.reason, false);
  }

  /**
   * One two-way pass under the Settings rules. Inbound: new/changed library files become or
   * refresh system links. Outbound: a renamed system link renames the library file, and a
   * vanished decision document is re-uploaded. Conflicts follow the policy; a manual policy
   * reports and writes nothing for that item. Every applied item updates the sync state.
   */
  private async synchronizeInternal(
    kind: M365Kind, dryRun: boolean, reasonText: string, viaJob: boolean,
  ): Promise<Json> {
    const ctx = await this.context(kind, viaJob);
    if (!ctx.cfg.sync_enabled && viaJob) {
      return { kind, skipped: true, reason: 'sync_enabled is off in Settings' };
    }
    const scan = await this.scanRemote(ctx);
    const stateJson = await this.door(viaJob,
      Prisma.sql`SELECT m365_sync_state_json(${kind}::text) AS r`);
    const linksJson = await this.door(viaJob,
      Prisma.sql`SELECT m365_file_links_json(${kind}::text) AS r`);
    const state = (Array.isArray(stateJson.items) ? stateJson.items : []) as unknown as M365SyncStateRow[];
    const links = (Array.isArray(linksJson.items) ? linksJson.items : []) as unknown as M365SyncLinkRow[];
    const remoteById = new Map(scan.items.map((i) => [i.id, i]));
    const linksByItem = new Map<string, M365SyncLinkRow[]>();
    for (const l of links) {
      const list = linksByItem.get(l.item_id) ?? [];
      list.push(l);
      linksByItem.set(l.item_id, list);
    }
    const plan = m365SyncPlan({
      remote: scan.items, state, links,
      direction: ctx.cfg.direction ?? 'two_way',
      conflict_policy: ctx.cfg.conflict_policy ?? 'manual',
      delete_propagation: ctx.cfg.sync_delete_propagation === true,
      scan_complete: scan.complete,
    });
    const counts: Record<string, number> = {};
    const conflicts: { item_id: string; reason: string }[] = [];
    const missing: string[] = [];
    let applied = 0;
    let failed = 0;
    for (const action of plan) {
      counts[action.kind] = (counts[action.kind] ?? 0) + 1;
      if (action.kind === 'report_conflict') conflicts.push({ item_id: action.item_id, reason: action.reason });
      if (action.kind === 'report_missing') missing.push(action.item_id);
      if (dryRun || action.kind === 'noop'
        || action.kind === 'report_conflict' || action.kind === 'report_missing') continue;
      try {
        const remote = remoteById.get(action.item_id);
        if ((action.kind === 'link_remote' || action.kind === 'update_link') && remote) {
          const existing = linksByItem.get(action.item_id) ?? [];
          if (existing.length === 0) {
            const target = m365SyncLinkTarget(ctx.cfg, remote);
            await this.saveLinkRow(kind, target.entity_type, target.local_id, {
              id: remote.id, name: target.name, is_folder: false, size: remote.size,
              web_url: remote.web_url, mime_type: null, created_at: null,
              modified_at: remote.modified_at, drive_id: remote.drive_id,
              download_url: null, child_count: null,
            }, target.relation, reasonText, viaJob);
          } else {
            for (const link of existing) {
              await this.saveLinkRow(kind, link.entity_type, link.local_id, {
                id: remote.id, name: remote.name, is_folder: false, size: remote.size,
                web_url: remote.web_url, mime_type: null, created_at: null,
                modified_at: remote.modified_at, drive_id: remote.drive_id,
                download_url: null, child_count: null,
              }, 'synchronized', reasonText, viaJob);
            }
          }
        } else if (action.kind === 'rename_remote' && remote) {
          const link = (linksByItem.get(action.item_id) ?? [])[0];
          if (link && link.name !== remote.name) {
            await this.graph(ctx, 'PATCH', `${this.drive(ctx)}/items/${encodeURIComponent(action.item_id)}`,
              { json: { name: link.name } });
            remote.name = link.name;
          }
        } else if (action.kind === 'unlink_deleted') {
          for (const link of linksByItem.get(action.item_id) ?? []) {
            await this.door(viaJob, Prisma.sql`SELECT m365_file_link_delete(
              ${kind}::text, ${link.id}::uuid, ${reasonText}::text) AS r`);
          }
          await this.door(viaJob, Prisma.sql`SELECT m365_sync_state_delete(
            ${kind}::text, ${action.item_id}::text, ${reasonText}::text) AS r`);
        } else if (action.kind === 'reupload_decision') {
          const link = (linksByItem.get(action.item_id) ?? [])
            .find((l) => l.entity_type === 'decision');
          if (link) await this.linkDecisionDocument(kind, link.local_id, { reason: reasonText }, viaJob);
          await this.door(viaJob, Prisma.sql`SELECT m365_sync_state_delete(
            ${kind}::text, ${action.item_id}::text, ${reasonText}::text) AS r`);
        }
        if (remote && action.kind !== 'unlink_deleted') {
          await this.door(viaJob, Prisma.sql`SELECT m365_sync_state_save(${JSON.stringify({
            kind, drive_id: remote.drive_id, item_id: remote.id, name: remote.name,
            path: remote.path, size: remote.size, etag: remote.etag,
            modified_at: remote.modified_at,
          })}::jsonb, ${reasonText}::text) AS r`);
        }
        applied += 1;
      } catch {
        failed += 1;
      }
    }
    const result: Json = {
      kind, dry_run: dryRun, root: scan.root, scanned: scan.items.length,
      scan_complete: scan.complete, direction: ctx.cfg.direction ?? 'two_way',
      conflict_policy: ctx.cfg.conflict_policy ?? 'manual',
      delete_propagation: ctx.cfg.sync_delete_propagation === true,
      counts, applied, failed, conflicts, missing,
      actions: plan.map((a) => ({ kind: a.kind, item_id: a.item_id, reason: a.reason })),
    };
    await this.record(kind, 'synchronization', failed > 0 ? 'failed' : 'ok', null, null,
      { scanned: scan.items.length, counts, applied, failed, dry_run: dryRun }, null, viaJob);
    return result;
  }

  /**
   * Live upload/download round-trip from the screen: upload a probe file with a random
   * token, download it back through Graph, verify byte equality by SHA-256, then delete
   * the probe (unless the admin keeps it). Proves write and read in the provider protocol.
   */
  async roundtrip(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(roundtripBody, raw);
    const ctx = await this.context(rawKind);
    const token = randomBytes(24).toString('hex');
    const name = `roundtrip-${token.slice(0, 12)}.txt`;
    const bytes = Buffer.from(`sharepoint-roundtrip ${token}\n`, 'utf8');
    const expectedSha = createHash('sha256').update(bytes).digest('hex');
    const folder = b.folder_path ?? this.rootPath(ctx.cfg);
    const item = await this.uploadBytes(ctx, folder, undefined, name, bytes,
      'text/plain; charset=utf-8', 'fail');
    let downloadedSha: string;
    let downloadedBytes: number;
    let deleted = false;
    try {
      const { data } = await this.graph(ctx, 'GET',
        `${this.drive(ctx)}/items/${encodeURIComponent(item.id)}?$select=id,name,size,file,parentReference`);
      const fresh = mapM365Item(data);
      // mapM365Item already drops a download URL off the Microsoft allowlist.
      if (!fresh.download_url) {
        throw new ProblemException(502, 'service_unavailable',
          { detail: 'Microsoft Graph returned no download URL on a Microsoft host for the probe file.' });
      }
      // Redirects are followed by hand, at most 5, and every hop must stay on
      // the SharePoint/OneDrive allowlist: an open redirect off a Microsoft
      // host must not turn the probe into an SSRF fetch.
      let res: Awaited<ReturnType<M365FilesService['pinnedFetch']>> | null = null;
      let downloadUrl = fresh.download_url;
      for (let hop = 0; hop <= 5; hop += 1) {
        let hopRes: Awaited<ReturnType<M365FilesService['pinnedFetch']>>;
        try {
          hopRes = await this.pinnedFetch(downloadUrl, { method: 'GET', headers: {} });
        } catch {
          throw new ProblemException(502, 'service_unavailable',
            { detail: 'The probe file could not be downloaded from Microsoft Graph.' });
        }
        if (hopRes.status < 300 || hopRes.status >= 400) { res = hopRes; break; }
        const next = hopRes.headers.location ?? null;
        const resolved = next ? new URL(next, downloadUrl).toString() : '';
        if (!m365TransferUrlAllowed(resolved)) {
          throw new ProblemException(502, 'service_unavailable',
            { detail: 'Microsoft Graph redirected the probe download to an unexpected host; it was refused.' });
        }
        downloadUrl = resolved;
      }
      if (!res) {
        throw new ProblemException(502, 'service_unavailable',
          { detail: 'Microsoft Graph redirected the probe download too many times.' });
      }
      if (!res.ok) {
        throw new ProblemException(502, 'service_unavailable',
          { detail: `Microsoft Graph refused the probe download (http_${res.status}).` });
      }
      const got = res.body;
      downloadedBytes = got.length;
      downloadedSha = createHash('sha256').update(got).digest('hex');
    } finally {
      if (!b.keep_file) {
        await this.graph(ctx, 'DELETE', `${this.drive(ctx)}/items/${encodeURIComponent(item.id)}`)
          .then(() => { deleted = true; })
          .catch(() => undefined);
      }
    }
    const ok = downloadedSha === expectedSha && downloadedBytes === bytes.length;
    await this.record(ctx.kind, 'roundtrip_test', ok ? 'ok' : 'failed', item.id, item.drive_id,
      { name, size: bytes.length, sha256: expectedSha, downloaded_bytes: downloadedBytes, deleted },
      ok ? null : 'downloaded probe bytes differ from the uploaded probe');
    if (!ok) {
      throw new ProblemException(502, 'service_unavailable',
        { detail: 'The downloaded probe file differs from the uploaded probe file.' });
    }
    return {
      kind: ctx.kind, ok: true, item, folder, size: bytes.length,
      sha256: expectedSha, downloaded_bytes: downloadedBytes, deleted,
    };
  }

  async listEvents(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(Prisma.sql`SELECT m365_file_events_json(${kind}::text) AS r`);
  }

  /** Point 9 Mobile surface: read-only summary over the recorded state, no secrets. */
  async mobileSummary(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    const [status, events, links] = await Promise.all([
      this.connectionStatus(kind), this.listEvents(kind), this.listLinks(kind)]);
    return m365MobileSummary(kind, status, events, links) as unknown as Json;
  }

  /** Point 9 Report Center surface: real totals and sanitized log, no secrets. */
  async reportCenter(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    const [status, events, links] = await Promise.all([
      this.connectionStatus(kind), this.listEvents(kind), this.listLinks(kind)]);
    return m365ReportCenter(kind, status, events, links) as unknown as Json;
  }
}
