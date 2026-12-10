import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const code = z.string().trim().min(1).max(60);
const rule = z.object({
  key: code,
  enabled: z.boolean(),
  source_register: code,
  when: z.object({ field: code, equals: z.string().max(100) }).strict().nullable(),
  target_register: code,
  // 0.15.9898: 'hlc_ready' is the deprecated alias of 'generic'; both stay accepted.
  message_key: z.enum(['hlc_ready', 'generic']),
}).strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), rules: z.array(rule).max(40) }).strict();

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
export class ReadyNotifyService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { rules: j.rules, registers: j.registers, version: j.version, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/ready-notify */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT ready_notify_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/ready-notify */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_ready_notify(${JSON.stringify({ rules: b.rules })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
