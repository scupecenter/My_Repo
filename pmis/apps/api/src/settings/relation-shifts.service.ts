import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const code = z.string().trim().min(1).max(60);
const pair = z.object({ key: code, enabled: z.boolean(), blocker_register: code, blocker_field: code, blocked_register: code, blocked_field: code }).strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), pairs: z.array(pair).max(20) }).strict();
const closeSchema = z.object({ status: z.enum(['applied', 'dismissed']), new_record: uuidSchema.nullish() }).strict();

interface CfgJson { enabled: boolean; pairs: unknown[]; version: number; updated_at: string | null; updated_by: string | null; registers: unknown[] }

/**
 * Migration 4209: relation scheduling (setting registers.relation_scheduling). Reads need the Settings screen (admin.settings view); the write goes through
 * admin_save_relation_scheduling (admin.settings edit, reason, If-Match, validated, audited). The daily job proposes; a person who holds the entry right of the
 * blocked record makes the new version with the existing mechanism, then closes the proposal as applied. Nothing here writes a record.
 */
@Injectable()
export class RelationShiftsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, pairs: j.pairs, registers: j.registers, version: j.version, updated_at: j.updated_at, updated_by };
  }

  async get(auth: AuthContext) {
    void auth;
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT relation_scheduling_json() AS j`;
    return this.dto(r[0]!.j);
  }

  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_relation_scheduling(${JSON.stringify({ enabled: b.enabled, pairs: b.pairs })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  async proposals(q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    const status = typeof q.status === 'string' && ['open', 'applied', 'dismissed', 'all'].includes(q.status) ? q.status : 'open';
    return { items: (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT relation_shift_proposals_json(${status}::text) AS j`))[0]!.j };
  }

  async close(id: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(closeSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT relation_shift_proposal_close(${id}::uuid, ${b.status}::text, ${b.new_record ?? null}::uuid) AS j`))[0]!.j;
  }

  async chain(key: string, entity: string): Promise<{ items: unknown[] }> {
    if (!uuidSchema.safeParse(entity).success || key.length > 80) throw problems.notFound();
    return { items: (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT record_relation_chain(${key}::text, ${entity}::uuid) AS j`))[0]!.j };
  }
}
