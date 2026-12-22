import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/outbound.service';

const reason = z.string().trim().min(3).max(1000);
const saveSchema = z.object({
  id: z.string().uuid().nullable().default(null),
  code: z.string().regex(/^[a-z][a-z0-9_-]{1,60}$/),
  name_en: z.string().trim().min(1).max(200),
  name_ar: z.string().trim().max(200).default(''),
  project_id: z.string().uuid().nullable().default(null),
  region_id: z.number().int().positive().nullable().default(null),
  endpoint_url: z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.'),
  auth_header: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,60}$/).default('Authorization'),
  secret: z.string().min(1).max(2000).optional(),
  clear_secret: z.boolean().default(false),
  enabled: z.boolean().default(false),
  refresh_minutes: z.number().int().min(1).max(1440).default(60),
  reason,
}).strict();

interface SourceForRead {
  id: string; code: string; endpoint_url: string; auth_header: string;
  secret_enc: string | null; enabled: boolean;
  project_id: string | null; region_id: number | null;
}

const MAX_READ_BYTES = 262144;

/**
 * DIRECT-ACT-47 (migration 10102): external data sources for the Report
 * Center dashboards. An admin configures a source entirely from the
 * screen (explicit project/region scope, https endpoint link, sealed
 * secret, refresh cadence), tests the connection, activates or
 * deactivates it instantly and deletes it with its secret. The secret
 * is sealed with the same crypto as the external integrations and is
 * never returned; a live read decrypts it in memory for one
 * pinned-https request (the outbound SSRF guard), so no server
 * environment and no extra code are needed after admin data entry.
 * The database doors own the scope check: a source outside the
 * caller's reports regions answers not_found, never a leak.
 */
@Injectable()
export class ReportExternalSourceService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages report external sources.' });
    }
  }

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The secret sealing key is not configured.' });
    return k;
  }

  private uuid(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The source id.' }]);
    return id;
  }

  /** GET /exports/external-sources: the admin settings list, secret-free. */
  async list() {
    await this.requireAdmin();
    return this.door.doorJ(Prisma.sql`SELECT report_external_sources_json() AS j`);
  }

  /** GET /exports/external-sources/visible: enabled sources in the caller's scope, for the dashboard cards. */
  async visible(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'reports');
    return this.door.doorJ(Prisma.sql`SELECT report_external_sources_visible_json() AS j`);
  }

  /** PUT /exports/external-sources: create or update one source from the screen. */
  async save(raw: unknown) {
    await this.requireAdmin();
    const b = parse(saveSchema, raw);
    const bad = await checkWebhookUrl(b.endpoint_url);
    if (bad) throw problems.validation([{ path: '/endpoint_url', code: 'invalid', message: bad }]);
    const enc = b.secret ? encryptSecret(this.encKey(), 'report_external_source', Buffer.from(b.secret, 'utf8')) : null;
    return this.door.doorJ(Prisma.sql`
      SELECT report_external_source_save(${b.id}::uuid, ${b.code}::text, ${b.name_en}::text,
        ${b.name_ar}::text, ${b.project_id}::uuid, ${b.region_id}::integer,
        ${b.endpoint_url}::text, ${b.auth_header}::text, ${enc}::text,
        ${b.clear_secret}::boolean, ${b.enabled}::boolean,
        ${b.refresh_minutes}::integer, ${b.reason}::text) AS j`);
  }

  /** DELETE /exports/external-sources/:id: audited delete, secret wiped with the row. */
  async remove(id: string, raw: unknown) {
    await this.requireAdmin();
    const b = parse(z.object({ reason }).strict(), raw);
    return this.door.doorJ(Prisma.sql`
      SELECT report_external_source_delete(${this.uuid(id)}::uuid, ${b.reason}::text) AS j`);
  }

  /** One pinned-https live read of a source; the secret never leaves memory. */
  private async fetchSource(src: SourceForRead): Promise<{ status: 'ok' | 'blocked' | 'failed'; detail: string; http_status: number | null; data: unknown }> {
    const resolved = await resolveWebhookUrl(src.endpoint_url);
    if ('error' in resolved) return { status: 'blocked', detail: resolved.error, http_status: null, data: null };
    const headers: Record<string, string> = { accept: 'application/json' };
    if (src.secret_enc) {
      let secret: string;
      try {
        secret = decryptSecret(this.encKey(), 'report_external_source', src.secret_enc).toString('utf8');
      } catch {
        return { status: 'failed', detail: 'The stored secret cannot be read.', http_status: null, data: null };
      }
      headers[src.auth_header.toLowerCase()] = secret;
    }
    try {
      const r = await requestPinnedHttpsBody(resolved.target, {
        method: 'GET', headers, timeoutMs: 10000, maxResponseBytes: MAX_READ_BYTES,
      });
      if (r.status < 200 || r.status >= 300) {
        return { status: 'failed', detail: `HTTP ${r.status}`, http_status: r.status, data: null };
      }
      const text = r.body.toString('utf8');
      let data: unknown = text.slice(0, 20000);
      try { data = JSON.parse(text) as unknown; } catch { /* plain text source: keep the text */ }
      return { status: 'ok', detail: `HTTP ${r.status}, ${r.body.length} bytes`, http_status: r.status, data };
    } catch (e) {
      return { status: 'failed', detail: (e instanceof Error ? e.message : 'read failed').slice(0, 500), http_status: null, data: null };
    }
  }

  /** POST /exports/external-sources/:id/test: one connection test, outcome recorded, no secret returned. */
  async test(id: string, raw: unknown) {
    await this.requireAdmin();
    const b = parse(z.object({ reason }).strict(), raw);
    const src = await this.door.doorJ<SourceForRead>(Prisma.sql`
      SELECT report_external_source_for_read(${this.uuid(id)}::uuid, true) AS j`);
    const r = await this.fetchSource(src);
    const row = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT report_external_source_test_record(${this.uuid(id)}::uuid, ${r.status}::text,
        ${r.detail}::text, ${b.reason}::text) AS j`);
    return { ...row, test_status: r.status, test_detail: r.detail, http_status: r.http_status };
  }

  /** GET /exports/external-sources/:id/read: the live dashboard read, scope-checked in the database. */
  async read(auth: AuthContext, id: string) {
    await this.access.requireModuleView(auth, 'reports');
    const src = await this.door.doorJ<SourceForRead>(Prisma.sql`
      SELECT report_external_source_for_read(${this.uuid(id)}::uuid, false) AS j`);
    if (!src.enabled) {
      return { id: src.id, code: src.code, status: 'blocked' as const, detail: 'The source is deactivated.', http_status: null, as_of: new Date().toISOString(), data: null };
    }
    const r = await this.fetchSource(src);
    await this.door.doorJ(Prisma.sql`
      SELECT report_external_source_read_record(${this.uuid(id)}::uuid, ${r.status}::text) AS j`);
    return { id: src.id, code: src.code, status: r.status, detail: r.detail, http_status: r.http_status, as_of: new Date().toISOString(), data: r.data };
  }
}
