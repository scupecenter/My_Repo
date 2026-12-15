import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { validateTemplateDefinition, type TemplateDto } from './report-template';

/**
 * C1-2 (migration 10261): report definition templates.
 * The database decides (report_template_* functions): which templates the caller may use, who may manage
 * them (action reports.manage_templates), and what is audited. The API only validates the shape of the
 * caller's input. Instantiating a template creates the caller's own saved view through sv_save, so the
 * saved-view doors decide exactly what the caller may build — a template never widens what anyone gets.
 * Editing a template never changes the reports made from it; only an explicit re-apply does.
 */
const reason = z.string().trim().min(3).max(1000);
const scopeType = z.enum(['organisation', 'team', 'project']);
const definitionSchema = z.record(z.string(), z.unknown());
const saveSchema = z.object({
  id: uuidSchema.optional(), name: z.string().trim().min(1).max(120),
  scope_type: scopeType, scope_key: z.string().trim().min(1).max(120),
  definition: definitionSchema, version: z.number().int().min(1).optional(), reason,
}).strict();
const instantiateSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), reason }).strict();
const reapplySchema = z.object({ version: z.number().int().min(1), report_id: uuidSchema, reason }).strict();
const defaultSchema = z.object({
  scope_type: z.enum(['team', 'project']), scope_key: z.string().trim().min(1).max(120),
  template_id: uuidSchema.nullable(), reason,
}).strict();
const deleteSchema = z.object({ reason }).strict();

@Injectable()
export class ReportTemplatesService {
  constructor(private readonly db: DbService) {}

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

  async list(): Promise<{ items: TemplateDto[] }> {
    const items = await this.run<TemplateDto[]>(Prisma.sql`SELECT report_templates_json() AS r`);
    return { items: items ?? [] };
  }

  async get(id: string): Promise<TemplateDto | null> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    return this.run<TemplateDto | null>(Prisma.sql`SELECT report_template_json(${id}::uuid) AS r`);
  }

  async versions(id: string): Promise<{ items: { version: number; definition: unknown; changed_by: string | null; changed_at: string; reason: string | null }[] }> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const items = await this.run<{ version: number; definition: unknown; changed_by: string | null; changed_at: string; reason: string | null }[]>(Prisma.sql`SELECT report_template_versions_json(${id}::uuid) AS r`);
    return { items: items ?? [] };
  }

  async uses(id: string): Promise<{ items: { report_id: string; report_name: string; template_version: number; used_by: string | null; used_at: string }[] }> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const items = await this.run<{ report_id: string; report_name: string; template_version: number; used_by: string | null; used_at: string }[]>(Prisma.sql`SELECT report_template_uses_json(${id}::uuid) AS r`);
    return { items: items ?? [] };
  }

  async default(scopeTypeValue: string, scopeKey: string): Promise<TemplateDto | null> {
    if (scopeTypeValue !== 'team' && scopeTypeValue !== 'project') throw problems.validation([{ path: '/scope_type', code: 'invalid' }]);
    if (!scopeKey || scopeKey.length > 120) throw problems.validation([{ path: '/scope_key', code: 'invalid' }]);
    return this.run<TemplateDto | null>(Prisma.sql`SELECT report_template_default_json(${scopeTypeValue}::text, ${scopeKey}::text) AS r`);
  }

  async save(body: unknown): Promise<unknown> {
    const b = parse(saveSchema, body);
    const errors = validateTemplateDefinition(b.definition);
    if (errors.length) throw problems.validation(errors.map((message) => ({ path: '/definition', code: 'invalid' as const, message })));
    return this.run(Prisma.sql`SELECT report_template_save(${b.id ?? null}::uuid, ${b.name}::text, ${b.scope_type}::text, ${b.scope_key}::text, ${JSON.stringify(b.definition)}::jsonb, ${b.version ?? null}::int, ${b.reason}::text) AS r`);
  }

  async publish(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(deleteSchema, body);
    return this.run(Prisma.sql`SELECT report_template_publish(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async archive(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(deleteSchema, body);
    return this.run(Prisma.sql`SELECT report_template_archive(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async instantiate(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(instantiateSchema, body);
    return this.run(Prisma.sql`SELECT report_template_instantiate(${id}::uuid, ${b.name ?? null}::text, ${b.reason}::text) AS r`);
  }

  async reapply(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(reapplySchema, body);
    return this.run(Prisma.sql`SELECT report_template_reapply(${id}::uuid, ${b.version}::int, ${b.report_id}::uuid, ${b.reason}::text) AS r`);
  }

  async setDefault(body: unknown): Promise<unknown> {
    const b = parse(defaultSchema, body);
    return this.run(Prisma.sql`SELECT report_template_set_default(${b.scope_type}::text, ${b.scope_key}::text, ${b.template_id ?? null}::uuid, ${b.reason}::text) AS r`);
  }
}
