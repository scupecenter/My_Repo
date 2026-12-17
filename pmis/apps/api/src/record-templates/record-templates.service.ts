import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import type { TemplateDef } from '../template-engine/template-engine';

const KEY = z.string().regex(/^[a-z][a-z0-9_-]{0,80}$/);
const saveSchema = z.object({
  register_key: KEY,
  name: z.string().trim().min(1).max(60),
  record_type: KEY.nullable().optional(),
  data: z.record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()])).refine((d) => Object.keys(d).length <= 200, 'At most 200 values.'),
  /** FT-19 (4260): shared with the whole team instead of personal-only. */
  shared: z.boolean().optional(),
}).strict();
const shareSchema = z.object({ shared: z.boolean() }).strict();

export interface RecordTemplateDto { id: string; register_key: string; name: string; record_type: string | null; data: Record<string, unknown>; created_at: string; shared: boolean; is_default: boolean; owner_id: string; owner_name: string | null; template_def?: TemplateDef }

/** One template/form engine (10900): a personal record template in the shared model; its values stay plain form fill. */
const withTemplateDef = (t: RecordTemplateDto): RecordTemplateDto => ({
  ...t,
  template_def: {
    kind: 'record_template', code: t.id, name_en: t.name, name_ar: '', enabled: true,
    fields: Object.keys(t.data ?? {}).map((key) => ({ key, label_en: key, label_ar: '', type: 'text' as const, required: false, options: [] })),
  },
});

/**
 * Record templates (improvement list item 8, migration 0741; sharing and the per-register default FT-19, migration 4260). The database returns the
 * caller's own plus the shared ones, default first. A template only fills a form: the normal create checks every right, field rule and value, so
 * using one widens nothing. Hidden, never deleted. Sharing is the owner's choice; naming the default of a register is a System Admin only.
 */
@Injectable()
export class RecordTemplatesService extends DoorService {
  constructor(db: DbService) {
    super(db);
  }


  async list(q: Record<string, unknown>): Promise<{ items: RecordTemplateDto[] }> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    return { items: (await this.run<RecordTemplateDto[]>(Prisma.sql`SELECT record_tpl_list(${key}::text) AS r`)).map(withTemplateDef) };
  }

  async save(body: unknown): Promise<RecordTemplateDto> {
    const b = parse(saveSchema, body);
    return withTemplateDef(await this.run(Prisma.sql`SELECT record_tpl_save(${b.register_key}::text, ${b.name}::text, ${b.record_type ?? null}::text, ${JSON.stringify(b.data)}::jsonb, ${b.shared ?? false}::boolean) AS r`));
  }

  async share(id: string, body: unknown): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(shareSchema, body);
    return withTemplateDef(await this.run(Prisma.sql`SELECT record_tpl_share(${id}::uuid, ${b.shared}::boolean) AS r`));
  }

  async setDefault(id: string): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return withTemplateDef(await this.run(Prisma.sql`SELECT record_tpl_set_default(${id}::uuid) AS r`));
  }

  archive(id: string): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT record_tpl_archive(${id}::uuid) AS r`);
  }
}
