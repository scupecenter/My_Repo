import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingReason } from '../platform/rules-setting.service';

const mode = z.enum(['first', 'last']);
const putSchema = z.object({ reason: settingReason, default: mode, registers: z.record(z.string().min(1).max(60), mode) }).strict();

interface PolicyJson {
  default: 'first' | 'last';
  registers: Record<string, 'first' | 'last'>;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Data > Imports > Duplicate rows in a file (migration 0432): `imports.duplicate_rows`. For a record that is in an upload file twice: "first" (the first row wins, as before) or "last"
 * (the later row wins, the earlier is set aside, listed in the review and the error report, never lost). A default for every register and an override per register.
 * Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database.
 */
@Injectable()
export class DuplicateRowsSettingsService extends RulesSettingService<PolicyJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT imp_duplicate_policy_json() AS j`,
      saveSql: (b, version) => Prisma.sql`SELECT admin_set_imp_duplicate_policy(${b.default}::text, ${JSON.stringify(b.registers)}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ default: j.default, registers: j.registers, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit }),
      readGuard: async () => undefined,
      writeGuard: async () => { await access.requireAdmin('settings', 'edit'); },
    });
  }
}
