import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const KEY = z.string().regex(/^[a-z][a-z0-9_-]{0,80}$/);
const saveSchema = z.object({
  register_key: KEY,
  name: z.string().trim().min(1).max(60),
  record_type: KEY.nullable().optional(),
  data: z.record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()])).refine((d) => Object.keys(d).length <= 200, 'At most 200 values.'),
}).strict();

export interface RecordTemplateDto { id: string; register_key: string; name: string; record_type: string | null; data: Record<string, unknown>; created_at: string }
export interface GalleryEntryDto { code: string; title_en: string; title_ar: string; desc_en: string; desc_ar: string; register_key: string; record_type: string | null; data: Record<string, unknown>; enabled: boolean }
export interface GalleryStateDto { entries: GalleryEntryDto[]; version: number; updated_at: string | null; can_edit: boolean }
const VALUES = z.record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()])).refine((d) => Object.keys(d).length <= 200, 'At most 200 values.');
const galleryPut = z.object({
  entries: z.array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    title_en: z.string().trim().min(1).max(60), title_ar: z.string().trim().min(1).max(60),
    desc_en: z.string().trim().max(300).optional(), desc_ar: z.string().trim().max(300).optional(),
    register_key: KEY, record_type: KEY.nullable().optional(), data: VALUES, enabled: z.boolean().optional(),
  }).strict()).max(60),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * Personal record templates (improvement list item 8, migration 0741). The database returns only the caller's own. A template only fills a form: the normal create
 * checks every right, field rule and value, so using one widens nothing. Hidden, never deleted.
 */
@Injectable()
export class RecordTemplatesService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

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

  async list(q: Record<string, unknown>): Promise<{ items: RecordTemplateDto[] }> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    return { items: await this.run<RecordTemplateDto[]>(Prisma.sql`SELECT record_tpl_list(${key}::text) AS r`) };
  }

  save(body: unknown): Promise<RecordTemplateDto> {
    const b = parse(saveSchema, body);
    return this.run(Prisma.sql`SELECT record_tpl_save(${b.register_key}::text, ${b.name}::text, ${b.record_type ?? null}::text, ${JSON.stringify(b.data)}::jsonb) AS r`);
  }

  archive(id: string): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT record_tpl_archive(${id}::uuid) AS r`);
  }

  /** FT-40 (migration 8074): the shared starter templates of the template gallery. Disabled entries are returned only to who may edit. */
  gallery(): Promise<GalleryStateDto> {
    return this.run(Prisma.sql`SELECT tpl_gallery_state() AS r`);
  }

  async setGallery(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<GalleryStateDto> {
    const { reason, ...body } = parse(galleryPut, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_tpl_gallery(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }
}
