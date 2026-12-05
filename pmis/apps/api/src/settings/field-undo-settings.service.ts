import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), window_minutes: z.number().int().min(1).max(1440) }).strict();

interface PolicyJson { window_minutes: number; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean }

/**
 * Settings, Registers > Undo last change (migration 0973): `registers.field_undo`, the minutes after a change in which one field of a register record can be undone.
 * Read by every signed-in user (the Duplicate dialog); changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database.
 */
@Injectable()
export class FieldUndoSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: PolicyJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { window_minutes: j.window_minutes, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/field-undo */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT reg_field_undo_policy_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/field-undo */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT admin_set_reg_field_undo_policy(${b.window_minutes}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
