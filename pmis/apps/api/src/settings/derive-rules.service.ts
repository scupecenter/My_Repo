import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { RulesSettingService, settingCode as code, settingReason } from '../platform/rules-setting.service';

const rule = z.object({
  key: code,
  enabled: z.boolean(),
  target_register: code,
  output: code,
  source_register: code,
  source: code,
  link_field: code.nullable(),
  site_fallback: z.boolean().optional(),
}).strict();
const putSchema = z.object({ reason: settingReason, rules: z.array(rule).max(60) }).strict();

interface CfgJson {
  rules: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  registers: { register_key: string; fields: { code: string; label_en: string; label_ar: string | null }[] }[];
}

/**
 * Migration 0363: the cross-register derive rules (setting derive.rules). Reads need the Settings screen (admin.settings view); the write goes through
 * admin_save_derive_rules (System Admin or a delegation of admin.settings edit for all regions, reason, If-Match, validated, audited). The values themselves are
 * read by derive_values() inside the register reads; this service only edits the rules.
 */
@Injectable()
export class DeriveRulesService extends RulesSettingService<CfgJson, typeof putSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: putSchema,
      getSql: Prisma.sql`SELECT derive_rules_json() AS j`,
      saveSql: (b, version) => Prisma.sql`
        SELECT admin_save_derive_rules(${JSON.stringify({ rules: b.rules })}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
      dto: (j, updated_by) => ({ rules: j.rules, registers: j.registers, version: j.version, updated_at: j.updated_at, updated_by }),
    });
  }}
