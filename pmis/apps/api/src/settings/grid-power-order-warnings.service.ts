import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingCode as code, settingReason } from '../platform/rules-setting.service';

const putSchema = z.object({
  reason: settingReason,
  enabled: z.boolean(),
  chains: z.array(z.array(code).min(2).max(20)).max(10),
  billing_after: code.nullable(),
}).strict();

interface CfgJson {
  enabled: boolean;
  chains: string[][];
  billing_after: string | null;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  fields: { code: string; label_en: string; label_ar: string | null }[];
}

/**
 * Q151 (migration 0063): the order warnings of the Grid power register. Reads need the Settings screen (admin.settings view); the write goes through
 * admin_save_grid_power_order_warnings (System Admin or a delegation of admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class GridPowerOrderWarningsService extends RulesSettingService<CfgJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT grid_power_order_warnings_json() AS j`,
      saveSql: (b, version) => Prisma.sql`
        SELECT admin_save_grid_power_order_warnings(${JSON.stringify({ enabled: b.enabled, chains: b.chains, billing_after: b.billing_after })}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ enabled: j.enabled, chains: j.chains, billing_after: j.billing_after ?? null, fields: j.fields, version: j.version, updated_at: j.updated_at, updated_by }),
    });
  }}
