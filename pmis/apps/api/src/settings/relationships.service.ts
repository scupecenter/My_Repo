import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Report2 relationships (migration 9111): the settings screen doors (GECOL enforcement and the
 * lifecycle propagation switches default OFF), contractor deactivate/reactivate with notify and
 * optional reassign of open work, user work reassign (ball + pending approval votes), and the
 * FK validate door/report. The database owns rights, rules and audit; this shapes the calls.
 */
const reason = z.string().trim().min(3).max(1000);
const saveSchema = z.object({
  values: z.object({
    enforce_gecol_contractor: z.boolean().optional(),
    cancel_notify: z.boolean().optional(),
    lifecycle_sync: z.boolean().optional(),
    lifecycle_sync_contractor: z.boolean().optional(),
    lifecycle_sync_user: z.boolean().optional(),
    lifecycle_sync_task: z.boolean().optional(),
    reciprocal_proposals: z.boolean().optional(),
  }).strict(),
  reason,
}).strict();
const contractorSchema = z.object({
  active: z.boolean(), force: z.boolean().optional(),
  reassign_to: z.guid().nullable().optional(), reason,
}).strict();
const reassignSchema = z.object({ to: z.guid(), reason }).strict();
const validateSchema = z.object({ reason }).strict();

@Injectable()
export class RelationshipsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    return (await this.db.tx.$queryRaw<{ j: T }[]>(sql))[0]!.j;
  }

  /** GET /settings/relationships */
  async get(): Promise<unknown> {
    await this.access.requireAdmin('settings', 'view');
    return this.one(Prisma.sql`SELECT relationships_settings_json() AS j`);
  }

  /** PUT /settings/relationships */
  async put(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(saveSchema, raw);
    return this.one(Prisma.sql`SELECT admin_save_relationships_settings(${JSON.stringify(b.values)}::jsonb, ${b.reason}::text) AS j`);
  }

  /** POST /settings/relationships/validate-fks */
  async validateFks(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(validateSchema, raw);
    return this.one(Prisma.sql`SELECT admin_validate_relationship_fks(${b.reason}::text) AS j`);
  }

  /** POST /settings/relationships/contractors/{id}/active */
  async setContractorActive(id: string, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(contractorSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_contractor_active_v2(${id}::uuid, ${b.active}::boolean,
      ${b.reason}::text, ${b.force ?? false}::boolean, ${b.reassign_to ?? null}::uuid) AS j`);
  }

  /** POST /settings/relationships/users/{id}/reassign */
  async reassignUser(id: string, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(reassignSchema, raw);
    return this.one(Prisma.sql`SELECT admin_reassign_user_work_v2(${id}::uuid, ${b.to}::uuid, ${b.reason}::text) AS j`);
  }
}
