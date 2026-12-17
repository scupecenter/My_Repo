import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingReason } from '../platform/rules-setting.service';

const putSchema = z.object({ reason: settingReason, enabled: z.boolean(), days: z.number().int().min(1).max(365) }).strict();

interface NoticeJson {
  enabled: boolean;
  days: number;
  default_days: number;
  min: number;
  max: number;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Imports > Template change notice (migration 0367, contract 0.15.203): `templates.change_notice` (P3, migration 0367): whether the notice of a new template version is written, and for how many days.
 * Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database
 * (admin_set_imports_async_rows, the rule of the calendar confirmation of 0072).
 */
@Injectable()
export class TemplateNoticeSettingsService extends RulesSettingService<NoticeJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT template_change_notice_json() AS j`,
      saveSql: (b, version) => Prisma.sql`SELECT admin_set_template_change_notice(${b.enabled}::boolean, ${b.days}::int, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ enabled: j.enabled, days: j.days, default_days: j.default_days, min: j.min, max: j.max, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit }),
      readGuard: async () => undefined,
      writeGuard: async () => { await access.requireAdmin('settings', 'edit'); },
    });
  }
}
