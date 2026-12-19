import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingCode as code, settingReason } from '../platform/rules-setting.service';

const rule = z.object({
  key: code,
  enabled: z.boolean(),
  source_register: code,
  when: z.object({ field: code, equals: z.string().max(100) }).strict().nullable(),
  target_register: code,
  // 0.15.9898: 'hlc_ready' is the deprecated alias of 'generic'; both stay accepted.
  message_key: z.enum(['hlc_ready', 'generic']),
}).strict();
const putSchema = z.object({ reason: settingReason, rules: z.array(rule).max(40) }).strict();

interface CfgJson {
  rules: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  registers: { register_key: string; name_en: string; name_ar: string | null; fields: { code: string; label_en: string; label_ar: string | null }[] }[];
}

/**
 * Migration 4216: the "ready" notices (setting registers.ready_notify). Reads need the Settings screen (admin.settings view); the write goes through
 * admin_save_ready_notify (System Admin or a delegation of admin.settings edit for all regions, reason, If-Match, validated, audited). The notices themselves are
 * sent by reg_ready_notify_apply() when a record is approved; this service only edits the rules.
 */
@Injectable()
export class ReadyNotifyService extends RulesSettingService<CfgJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT ready_notify_json() AS j`,
      saveSql: (b, version) => Prisma.sql`
        SELECT admin_save_ready_notify(${JSON.stringify({ rules: b.rules })}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ rules: j.rules, registers: j.registers, version: j.version, updated_at: j.updated_at, updated_by }),
    });
  }}
