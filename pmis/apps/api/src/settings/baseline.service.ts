import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD.');
const reason = z.string().trim().min(3).max(2000);
const createBody = z.object({ label: z.string().trim().min(1).max(200), reason }).strict();
const entryBody = z.object({ site_id: z.string().uuid(), milestone_code: z.string().trim().min(1).max(40), baseline_date: date.nullable(), reason }).strict();
const approveBody = z.object({ reason }).strict();
type Json = Record<string, unknown>;

/**
 * F-3 (migration 4126): Settings > Workflow > Baseline. Versions are created as drafts seeded from the plan in force, entries are edited
 * while the version is a draft (a milestone baseline follows the baseline of the previous milestone, the rule of mapping.csv line 22), and
 * approving supersedes the version in force. The database doors re-check the `baseline` module and write the audit rows.
 */
@Injectable()
export class BaselineService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
    return rows[0]?.r ?? {};
  }

  list(): Promise<Json> {
    return this.one(Prisma.sql`SELECT baseline_versions_json() AS r`);
  }

  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    await this.access.requireAdmin('baseline', 'edit');
    return this.one(Prisma.sql`SELECT baseline_version_create(${b.label}::text, ${b.reason}::text) AS r`);
  }

  get(id: string): Promise<Json> {
    return this.one(Prisma.sql`SELECT baseline_version_json(${id}::uuid) AS r`);
  }

  async saveEntry(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(entryBody, raw);
    await this.access.requireAdmin('baseline', 'edit');
    return this.one(Prisma.sql`SELECT baseline_entry_save(${id}::uuid, ${b.site_id}::uuid, ${b.milestone_code}::text, ${b.baseline_date}::date, ${b.reason}::text) AS r`);
  }

  async approve(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(approveBody, raw);
    await this.access.requireAdmin('baseline', 'edit');
    return this.one(Prisma.sql`SELECT baseline_version_approve(${id}::uuid, ${b.reason}::text) AS r`);
  }
}
