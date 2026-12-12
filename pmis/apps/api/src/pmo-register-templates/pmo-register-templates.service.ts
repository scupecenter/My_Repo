import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { RegistersService } from '../registers/registers.service';

const KEY = z.string().regex(/^[a-z][a-z0-9_-]{0,80}$/);
const PMO_TYPES = ['supportive', 'controlling', 'directive', 'strategic'] as const;
const REASON = z.string().trim().min(3).max(1000);
const rowSchema = z
  .record(
    z.string().max(100),
    z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()]),
  )
  .refine((d) => Object.keys(d).length <= 200, 'A starter row has at most 200 values.');
const saveSchema = z
  .object({
    register_key: KEY,
    name_en: z.string().trim().min(1).max(60),
    name_ar: z.string().trim().max(60).optional(),
    record_type: KEY.nullable().optional(),
    pmo_types: z.array(z.enum(PMO_TYPES)).max(4).optional(),
    rows: z.array(rowSchema).min(1).max(20),
    reason: REASON,
  })
  .strict();
const updateSchema = z
  .object({
    name_en: z.string().trim().min(1).max(60),
    name_ar: z.string().trim().max(60).optional(),
    record_type: KEY.nullable().optional(),
    pmo_types: z.array(z.enum(PMO_TYPES)).max(4).optional(),
    rows: z.array(rowSchema).min(1).max(20),
    reason: REASON,
  })
  .strict();
const reasonSchema = z.object({ reason: REASON }).strict();
const applySchema = z.object({ site_id: uuidSchema.optional() }).strict();

const contentSettingsSchema = z.object({ settings: z.record(z.string(), z.unknown()), reason: REASON, version: z.number().int().nullable().optional() }).strict();
const contentSaveSchema = z.object({ record: z.record(z.string(), z.unknown()), reason: REASON }).strict();

export interface PmoRegisterTemplateDto {
  id: string;
  register_key: string;
  name_en: string;
  name_ar: string | null;
  record_type: string | null;
  pmo_types: string[];
  is_default: boolean;
  is_system: boolean;
  is_active: boolean;
  rows: Record<string, unknown>[];
  version: number;
  enabled_for_current_type?: boolean;
  created_at: string;
  updated_at: string;
}
export interface PmoRegisterTemplateApplyResult {
  template_id: string;
  register_key: string;
  created: number;
  rejected: number;
  created_ids: string[];
  rejected_rows: { index: number; reason: string }[];
  bulk_action_id: string;
}

interface DefRow {
  register_key: string;
  module_key: string;
  site_scoped: boolean;
}

/**
 * PMO register templates (C3-8, migration 10423). A template is a named set of starter rows for one register.
 * Applying one creates a record per row through the normal register create path, so every right, field rule and
 * value check of a hand-made record applies to every starter row; a row that fails is reported and the rest
 * still land. Customising templates is admin-only; applying one needs `create` on the register.
 */
@Injectable()
export class PmoRegisterTemplatesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
  ) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async definition(key: string): Promise<DefRow> {
    const rows = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT register_key, module_key, site_scoped
      FROM register_definitions WHERE register_key = ${key} AND is_active AND enabled`);
    const d = rows[0];
    if (!d) throw problems.notFound('This register does not exist.');
    return d;
  }

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ register_key: string; current_pmo_type: string; items: PmoRegisterTemplateDto[] }> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    const def = await this.definition(key);
    if (!(await this.access.hasGrant(auth, def.module_key, 'read'))) throw problems.forbidden();
    return this.run(Prisma.sql`SELECT pmo_tpl_list(${key}::text) AS r`);
  }

  async save(auth: AuthContext, raw: unknown): Promise<PmoRegisterTemplateDto> {
    await this.access.requireAdmin('fields', 'edit');
    const b = parse(saveSchema, raw);
    return this.run(
      Prisma.sql`SELECT pmo_tpl_save(${b.register_key}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.record_type ?? null}::text, ${b.pmo_types ?? []}::text[], ${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text) AS r`,
    );
  }

  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<PmoRegisterTemplateDto> {
    await this.access.requireAdmin('fields', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const version = parseIfMatch(ifMatch);
    const b = parse(updateSchema, raw);
    return this.run(
      Prisma.sql`SELECT pmo_tpl_update(${id}::uuid, ${version}::int, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.record_type ?? null}::text, ${b.pmo_types ?? []}::text[], ${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text) AS r`,
    );
  }

  async setDefault(auth: AuthContext, id: string, raw: unknown): Promise<PmoRegisterTemplateDto> {
    await this.access.requireAdmin('fields', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(reasonSchema, raw);
    return this.run(Prisma.sql`SELECT pmo_tpl_set_default(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async archive(auth: AuthContext, id: string, raw: unknown): Promise<PmoRegisterTemplateDto> {
    await this.access.requireAdmin('fields', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(reasonSchema, raw);
    return this.run(Prisma.sql`SELECT pmo_tpl_archive(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async apply(auth: AuthContext, id: string, raw: unknown): Promise<PmoRegisterTemplateApplyResult> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(applySchema, raw);
    const tpl = await this.run<PmoRegisterTemplateDto>(Prisma.sql`SELECT pmo_tpl_get(${id}::uuid) AS r`);
    const def = await this.definition(tpl.register_key);
    if (!(await this.access.hasGrant(auth, def.module_key, 'create'))) throw problems.forbidden();
    const cur = await this.run<string>(Prisma.sql`SELECT pmo_tpl_current_type() AS r`);
    if (tpl.pmo_types.length > 0 && !tpl.pmo_types.includes(cur)) {
      throw problems.validation([{ path: '/template', code: 'wrong_pmo_type' }], 'This template is not enabled for the current PMO type.');
    }
    if (def.site_scoped && !b.site_id) {
      throw problems.validation([{ path: '/site_id', code: 'required' }], 'This register needs a site.');
    }
    const bulkActionId = randomUUID();
    const createdIds: string[] = [];
    const rejected: { index: number; reason: string }[] = [];
    for (let i = 0; i < tpl.rows.length; i++) {
      try {
        const made = await this.registers.create(auth, tpl.register_key, {
          ...(b.site_id ? { site_id: b.site_id } : {}),
          ...(tpl.record_type ? { record_type: tpl.record_type } : {}),
          data: tpl.rows[i],
        });
        createdIds.push(made.id as string);
      } catch (e) {
        rejected.push({ index: i, reason: e instanceof ProblemException ? (e.opts?.detail ?? e.code) : 'Failed to create the row.' });
      }
    }
    // One apply is one bulk-operation row; the records are the deliverable, so a failure here never fails the apply.
    try {
      const status = createdIds.length === 0 ? 'failed' : rejected.length === 0 ? 'done' : 'partial';
      await this.db.tx.$queryRaw(
        Prisma.sql`INSERT INTO register_bulk_operations (bulk_action_id, register_key, kind, actor_id, created_at, rows_created, rows_rejected, status)
          VALUES (${bulkActionId}::uuid, ${tpl.register_key}::text, 'template_apply', ${auth.user.id}::uuid, now(), ${createdIds.length}::int, ${rejected.length}::int, ${status}::text)
          ON CONFLICT (bulk_action_id) DO NOTHING`,
      );
    } catch {
      // Best effort only.
    }
    return {
      template_id: tpl.id,
      register_key: tpl.register_key,
      created: createdIds.length,
      rejected: rejected.length,
      created_ids: createdIds,
      rejected_rows: rejected,
      bulk_action_id: bulkActionId,
    };
  }

  // --- Content library (9928) ---
  async contentSettings() { return this.run(Prisma.sql`SELECT content_library_settings_state() AS r`); }
  async saveContentSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('fields', 'edit');
    const b = parse(contentSettingsSchema, raw);
    return this.run(Prisma.sql`SELECT admin_set_content_library_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS r`);
  }
  async content(q: Record<string, unknown>) {
    return this.run(Prisma.sql`SELECT content_library_json(${typeof q.kind === 'string' ? q.kind : null}::text, ${typeof q.q === 'string' ? q.q : null}::text) AS r`);
  }
  async saveContent(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('fields', 'edit');
    const b = parse(contentSaveSchema, raw);
    return this.run(Prisma.sql`SELECT content_library_save(${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS r`);
  }
}
