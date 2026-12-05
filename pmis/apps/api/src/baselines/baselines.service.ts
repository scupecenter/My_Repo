import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const createSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  label: z.string().trim().max(200).nullish(),
}).strict();
const entrySchema = z.object({
  site_id: z.string().uuid(),
  milestone_code: z.string().trim().min(1).max(40),
  baseline_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD.').nullable(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const approveSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

/**
 * Baseline writer (migration 8024). A draft is built by the database from baseline_proposal for every site that is not cancelled; approving it makes it the one approved baseline
 * and supersedes the previous one. Nothing is automatic. Both writes are audited by the database (baseline_create_draft, baseline_approve) with the reason.
 */
@Injectable()
export class BaselinesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /baselines */
  async list() {
    await this.access.requireAdmin('baseline', 'edit');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT baseline_versions_json() AS j`);
    return r[0]!.j;
  }

  /** POST /baselines */
  async createDraft(raw: unknown) {
    await this.access.requireAdmin('baseline', 'edit');
    const b = parse(createSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT baseline_create_draft(${b.label ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /baselines/:id (migration 8061): one version with its entries */
  async one(id: string) {
    await this.access.requireAdmin('baseline', 'view');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT baseline_version_json(${id}::uuid) AS j`);
    return r[0]!.j;
  }

  /** PUT /baselines/:id/entries (migration 8061): the date of one milestone of one site in a DRAFT; the milestone order rules are the database's */
  async saveEntry(id: string, raw: unknown) {
    await this.access.requireAdmin('baseline', 'edit');
    const b = parse(entrySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT baseline_entry_save(${id}::uuid, ${b.site_id}::uuid, ${b.milestone_code}::text, ${b.baseline_date}::date, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /baselines/:id/approve */
  async approve(id: string, raw: unknown) {
    await this.access.requireAdmin('baseline', 'edit');
    const b = parse(approveSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT baseline_approve(${id}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
