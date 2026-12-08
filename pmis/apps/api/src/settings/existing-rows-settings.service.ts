import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const mode = z.enum(['skip', 'update', 'create']);
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), default: mode, registers: z.record(z.string().min(1).max(60), mode) }).strict();

interface PolicyJson {
  default: 'skip' | 'update' | 'create';
  registers: Record<string, 'skip' | 'update' | 'create'>;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Data > Imports > Rows that match an existing record (DAY1-8, migration 4231): `imports.existing_rows`. What a row that matches an existing
 * record does: "update" (default, as before), "skip" (the row is set aside as an error row with the code `duplicate_skipped`, never approved, saved or
 * exported) or "create" (a new record, its unique key suffixed with " (2)"). A default for every register and an override per register; every register
 * import through the shared upload path reads it. Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all
 * regions, with a reason and If-Match, audited by the database.
 */
@Injectable()
export class ExistingRowsSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: PolicyJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { default: j.default, registers: j.registers, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/existing-rows */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT imp_existing_policy_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/existing-rows */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT admin_set_imp_existing_policy(${b.default}::text, ${JSON.stringify(b.registers)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
