import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * GAP2-18 (migration 8931): record retention, prepare-only. Rules per register, dry-run counts,
 * backup check and typed confirmation. Nothing here deletes, marks or locks a business row.
 */
const uuid = z.string().uuid();
const configBody = z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
const ruleBody = z.object({
  register_key: z.string().trim().min(1).max(80),
  retain_days: z.number().int().min(30).max(36500),
  name_en: z.string().trim().min(1).max(160),
  name_ar: z.string().trim().min(1).max(160),
  active: z.boolean().optional(),
  reason: z.string().trim().max(1000).optional(),
}).strict();
const dryRunBody = z.object({
  reason: z.string().trim().min(3).max(1000), note: z.string().trim().max(2000).optional(),
}).strict();
const confirmBody = z.object({
  run_id: uuid, confirm_text: z.string().trim().max(40),
  reason: z.string().trim().min(3).max(1000),
}).strict();

@Injectable()
export class RetentionService {
  constructor(private readonly db: DbService) {}

  private async call(sql: Prisma.Sql): Promise<unknown> {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return r[0]?.j;
  }

  getSettings() {
    return this.call(Prisma.sql`SELECT retention_settings_json() AS j`);
  }
  putSettings(ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(configBody, raw);
    return this.call(Prisma.sql`SELECT admin_set_retention(${JSON.stringify({ enabled: b.enabled })}::jsonb, ${b.reason}, ${version}) AS j`);
  }
  rules() {
    return this.call(Prisma.sql`SELECT retention_rules_json() AS j`);
  }
  saveRule(raw: unknown) {
    const b = parse(ruleBody, raw);
    return this.call(Prisma.sql`SELECT retention_rule_save(${JSON.stringify(b)}::jsonb) AS j`);
  }
  dryRun(raw: unknown) {
    const b = parse(dryRunBody, raw);
    return this.call(Prisma.sql`SELECT retention_dry_run(${JSON.stringify(b)}::jsonb) AS j`);
  }
  runs() {
    return this.call(Prisma.sql`SELECT retention_runs_json() AS j`);
  }
  confirm(raw: unknown) {
    const b = parse(confirmBody, raw);
    return this.call(Prisma.sql`SELECT retention_confirm(${JSON.stringify(b)}::jsonb) AS j`);
  }
}
