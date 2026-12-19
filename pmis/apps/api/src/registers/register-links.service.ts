import { registrySaveTail } from '../platform/rules-setting.service';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';

type Json = Record<string, unknown>;
const key = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const linkBody = z.object({
  from_register: key, field: key, to_register: key,
  enforce: z.boolean().optional(), same_site: z.boolean().optional(), enabled: z.boolean().optional(),
  // 0.15.9580: the ERP columns of the catalogue (optional; a 0713 body stays valid).
  link_type: z.enum(['one_many', 'many_one', 'parent_child']).nullable().optional(),
  erp_entity: z.string().trim().min(1).max(120).nullable().optional(),
  erp_relation: z.string().trim().min(1).max(120).nullable().optional(),
  direction: z.enum(['in', 'out', 'both']).optional(),
  integrity_mode: z.enum(['report', 'refuse']).optional(),
  resolve_external: z.boolean().optional(),
}).strip();
// N-030: PUT accepts what GET returns. `version` and `can_edit` of the GET answer may stay in the body: `can_edit` is ignored, `version` is the
// precondition when no If-Match header is sent (the header wins). Any other unknown key is still refused.
const saveBody = z.object({
  links: z.array(linkBody).max(300),
  ...registrySaveTail,
}).strict();

const repointQuery = z.object({ register: key, duplicate: z.string().uuid() }).strict();
const repointApplyBody = z.object({ register: key, duplicate: z.string().uuid(), expected: z.number().int().min(0).max(100000), reason: z.string().trim().min(3).max(1000) }).strict();
const repointRestoreBody = z.object({ batch_id: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict();

/**
 * Migration 0713: Settings > Register links, on the D60 table `register_links`. Every signed-in user reads it (the record form needs it to draw
 * the pickers); only the System Admin or an all-regions delegate of `settings` edits it, with a reason, the ETag and the audit (the database decides).
 */
@Injectable()
export class RegisterLinksService extends DoorService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db);
  }

  private door(sql: Prisma.Sql): Promise<Json> {
    return this.savepointDoor('reg_links', sql);
  }

  /** Migration 1662 (R3-18): physical re-pointing of links that name a merged duplicate. Dry run, apply (needs the previewed count) and restore are admin doors (settings, all regions, reason, audited). */
  async repointPreview(rawRegister: unknown, rawDuplicate: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const q = parse(repointQuery, { register: rawRegister, duplicate: rawDuplicate });
    return this.door(Prisma.sql`SELECT admin_link_repoint_preview(${q.register}::text, ${q.duplicate}::uuid) AS r`);
  }

  async repointApply(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(repointApplyBody, raw);
    return this.door(Prisma.sql`SELECT admin_link_repoint_apply(${b.register}::text, ${b.duplicate}::uuid, ${b.expected}::int, ${b.reason}::text) AS r`);
  }

  async repointRestore(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(repointRestoreBody, raw);
    return this.door(Prisma.sql`SELECT admin_link_repoint_restore(${b.batch_id}::uuid, ${b.reason}::text) AS r`);
  }

  async repointLog(rawLimit: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const limit = parse(z.coerce.number().int().min(1).max(200).default(50), rawLimit);
    return this.door(Prisma.sql`SELECT admin_link_repoint_log(${limit}::int) AS r`);
  }

  list(): Promise<Json> {
    return this.door(Prisma.sql`SELECT register_link_catalogue() AS r`);
  }

  /** Links review gap 5: what the existing records would do under Enforce (read only; a settings viewer). Counts only, never a value. */
  async check(register: string | undefined, field: string | undefined): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const r = key.safeParse(register), f = key.safeParse(field);
    if (!r.success || !f.success) throw problems.validation([{ path: '/register', code: 'invalid', message: 'register and field are a register key and a field code.' }]);
    const out = await this.door(Prisma.sql`SELECT register_link_enforce_check(${r.data}::text, ${f.data}::text) AS r`);
    if (!out || Object.keys(out).length === 0) throw problems.notFound();
    return out;
  }

  async save(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const v = ifMatch === undefined || ifMatch.trim() === '' ? (b.version ?? null) : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_register_link_catalogue_save(${JSON.stringify(b.links)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }
}
