import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingReason } from '../platform/rules-setting.service';

// The shape of the tree is checked by the database (admin_set_nav_layout, field errors under /layout); here only the envelope.
const putSchema = z.object({
  reason: settingReason,
  layout: z.union([z.null(), z.record(z.string(), z.unknown())]),
}).strict();

interface NavLayoutJson {
  layout: unknown;
  is_default: boolean;
  catalogue: string[];
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * The shared layout of the side menu (migration 0081, contract 0.15.1): `nav.layout`. Read by every signed-in user; changed by a System Admin or a delegate of
 * `settings` edit for all regions, with a reason and If-Match, validated and audited by the database (admin_set_nav_layout: nav_layout_update / nav_layout_reset).
 */
@Injectable()
export class NavLayoutService extends RulesSettingService<NavLayoutJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT nav_layout_json() AS j`,
      saveSql: (b, version) => Prisma.sql`SELECT admin_set_nav_layout(${b.layout === null ? null : JSON.stringify(b.layout)}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ layout: j.layout ?? null, is_default: j.is_default, catalogue: j.catalogue, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit }),
      readGuard: async () => undefined,
      writeGuard: async () => { await access.requireAdmin('settings', 'edit'); },
    });
  }
}
