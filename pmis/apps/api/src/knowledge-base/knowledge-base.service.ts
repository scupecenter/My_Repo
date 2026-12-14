import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { problems } from '../common/problem';
import { parseIfMatch } from '../common/etag';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { evaluateSources, type KnowledgeGovernanceSettings } from './knowledge-governance.rules';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reason = z.string().trim().min(3).max(1000);
/** The fields of a page. Which values are valid (slug, role codes, path) is decided by the database door, so the screen and the API share one rule. */
const fields = {
  slug: z.string().max(80), title_en: z.string().max(400), title_ar: z.string().max(400).nullable(), summary_en: z.string().max(1000).nullable(),
  summary_ar: z.string().max(1000).nullable(), body_en: z.string().max(200000), body_ar: z.string().max(200000).nullable(), category: z.string().max(60),
  route: z.string().max(300).nullable(), roles: z.array(z.string().max(60)).max(60), sort: z.number().int().min(0).max(100000),
};
const createSchema = z.object({ reason, slug: fields.slug, title_en: fields.title_en, title_ar: fields.title_ar.optional(), summary_en: fields.summary_en.optional(),
  summary_ar: fields.summary_ar.optional(), body_en: fields.body_en.optional(), body_ar: fields.body_ar.optional(), category: fields.category.optional(),
  route: fields.route.optional(), roles: fields.roles.optional(), sort: fields.sort.optional() }).strict();
const updateSchema = z.object({ reason, slug: fields.slug.optional(), title_en: fields.title_en.optional(), title_ar: fields.title_ar.optional(),
  summary_en: fields.summary_en.optional(), summary_ar: fields.summary_ar.optional(), body_en: fields.body_en.optional(), body_ar: fields.body_ar.optional(),
  category: fields.category.optional(), route: fields.route.optional(), roles: fields.roles.optional(), sort: fields.sort.optional() }).strict();
const statusSchema = z.object({ reason, status: z.enum(['draft', 'published', 'archived']) }).strict();
const attachSchema = z.object({ reason, file_id: z.guid() }).strict();
const governanceSource = z.object({
  id: z.string().trim().min(1).max(120),
  owner_id: z.string().trim().min(1).max(120).nullable(),
  approved_by: z.string().trim().min(1).max(120).nullable(),
  approved_at: z.string().datetime({ offset: true }).nullable(),
  expires_at: z.string().datetime({ offset: true }).nullable(),
  updated_at: z.string().datetime({ offset: true }),
  conflicts_with: z.array(z.string().trim().min(1).max(120)).max(100),
  approved_version: z.number().int().min(1).nullable().optional(),
  version: z.number().int().min(1).nullable().optional(),
  review_at: z.string().datetime({ offset: true }).nullable().optional(),
  revoked_at: z.string().datetime({ offset: true }).nullable().optional(),
  slug: z.string().trim().max(120).nullable().optional(),
  status: z.enum(['draft', 'published', 'archived']).nullable().optional(),
}).strict();
/** Settings are never taken from the request: the stored knowledge_base.governance setting decides. */
const governanceSchema = z.object({ sources: z.array(governanceSource).min(1).max(500).optional() }).strict();
const governanceSettingsSchema = z.object({
  reason, enabled: z.boolean(),
  stale_after_days: z.number().int().min(1).max(3650),
  expiry_warning_days: z.number().int().min(0).max(365),
  require_owner: z.boolean(), require_approval: z.boolean(),
  block_expired_citation: z.boolean(), block_conflicted_citation: z.boolean(), block_stale_citation: z.boolean(),
}).strict();
const governanceSetSchema = z.object({
  reason,
  owner_id: z.guid().nullable().optional(),
  review_at: z.string().datetime({ offset: true }).nullable().optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  conflicts_with: z.array(z.guid()).max(50).optional(),
  action: z.enum(['approve', 'revoke', 'restore']).optional(),
}).strict();
const settingsSchema = z.object({ reason, enabled: z.boolean(), help_button: z.boolean() }).strict();
const listSchema = z.object({
  q: z.string().trim().max(200).optional(), route: z.string().max(300).optional(), category: z.string().max(60).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(), limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();

/**
 * Knowledge Base, SOP wiki (N-135, migrations 2730 to 2732). Every read and write goes through the database functions kb_list, kb_get, kb_revisions,
 * kb_save, kb_set_status, kb_file_attach, kb_file_detach, kb_settings_json and admin_set_kb_settings: they decide who may read a page (published, audience,
 * module on) and who may write (the Library > Forms right), and they write the audit rows. This service only shapes the request.
 */
@Injectable()
export class KnowledgeBaseService {
  constructor(private readonly db: DbService) {}

  private id(raw: string): string {
    if (!UUID.test(raw)) throw problems.notFound();
    return raw;
  }

  private async one<T>(q: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(q);
    return r[0]!.j;
  }

  /** GET /knowledge-base/articles */
  list(query: Query) {
    const p = parse(listSchema, {
      q: oneParam(query, 'q'), route: oneParam(query, 'route'), category: oneParam(query, 'category'), status: oneParam(query, 'status'), limit: oneParam(query, 'limit'),
    });
    return this.one<unknown>(Prisma.sql`SELECT kb_list(${p.q ?? null}::text, ${p.route ?? null}::text, ${p.category ?? null}::text, ${p.status ?? null}::text, ${p.limit ?? 100}::int) AS j`);
  }

  /** GET /knowledge-base/articles/:id */
  get(id: string) {
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_get(${this.id(id)}::uuid) AS j`);
  }

  /** GET /knowledge-base/articles/:id/revisions */
  async revisions(id: string) {
    const items = await this.one<unknown[]>(Prisma.sql`SELECT kb_revisions(${this.id(id)}::uuid) AS j`);
    return { items };
  }

  /** POST /knowledge-base/articles */
  create(raw: unknown) {
    const { reason: why, ...body } = parse(createSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_save(NULL::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, NULL::int) AS j`);
  }

  /** PUT /knowledge-base/articles/:id */
  update(id: string, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(updateSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_save(${this.id(id)}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }

  /** POST /knowledge-base/articles/:id/status */
  setStatus(id: string, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(statusSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_set_status(${this.id(id)}::uuid, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /knowledge-base/articles/:id/files */
  attach(id: string, raw: unknown) {
    const b = parse(attachSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_file_attach(${this.id(id)}::uuid, ${b.file_id}::uuid, ${b.reason}::text) AS j`);
  }

  /** DELETE /knowledge-base/articles/:id/files/:fileId?reason= */
  detach(id: string, fileId: string, query: Query) {
    const why = parse(reason, oneParam(query, 'reason'));
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_file_detach(${this.id(id)}::uuid, ${this.id(fileId)}::uuid, ${why}::text) AS j`);
  }

  /**
   * Knowledge governance evaluation (platform review point 4) from the stored
   * settings only: with no sources, the published pages the caller may read
   * (kb_governance_evaluate); with sources, the same verdict shape for an
   * external source list. Writes nothing.
   */
  async governance(raw: unknown) {
    const b = parse(governanceSchema, raw ?? {});
    if (!b.sources) return this.one<unknown>(Prisma.sql`SELECT kb_governance_evaluate() AS j`);
    const settings = await this.governanceSettings();
    return { ...evaluateSources(b.sources, settings as KnowledgeGovernanceSettings), settings };
  }

  /** GET /knowledge-base/governance/citable: the indexing and citation gate. */
  citable() {
    return this.one<unknown>(Prisma.sql`SELECT kb_governance_citable() AS j`);
  }

  /** GET /knowledge-base/governance/deindex: every source an indexer must drop (editors). */
  deindex() {
    return this.one<unknown>(Prisma.sql`SELECT kb_governance_deindex() AS j`);
  }

  /** PUT /knowledge-base/articles/:id/governance: owner, dates, conflicts, approve/revoke/restore. */
  setGovernance(id: string, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(governanceSetSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_governance_set(${this.id(id)}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }

  /** GET /settings/knowledge-governance */
  governanceSettings() {
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_governance_settings_json() AS j`);
  }

  /** PUT /settings/knowledge-governance */
  putGovernanceSettings(ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(governanceSettingsSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT admin_set_kb_governance_settings(${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }

  /** GET /settings/knowledge-base */
  settings() {
    return this.one<{ version: number }>(Prisma.sql`SELECT kb_settings_json() AS j`);
  }

  /** PUT /settings/knowledge-base */
  putSettings(ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    return this.one<{ version: number }>(Prisma.sql`SELECT admin_set_kb_settings(${b.enabled}::boolean, ${b.help_button}::boolean, ${b.reason}::text, ${version}::int) AS j`);
  }
}
