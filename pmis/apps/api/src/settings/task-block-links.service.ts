import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * LNK-S4 opt-in rules (migration 4099, contract 0.15.4099): which register's pending records count as a reason in GET /tasks/{id}/blocked-by for a task code.
 * Off by default; a rule only shapes that answer. The database owns the rules, the checks and the audit.
 */
const createSchema = z.object({
  register_key: z.string().max(80),
  task_code: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const updateSchema = z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();

@Injectable()
export class TaskBlockLinksService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages these rules.' });
  }

  async get(): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT task_block_links_json() AS j`))[0]!.j;
  }

  async create(raw: unknown): Promise<{ id: string }> {
    await this.requireAdmin();
    const b = parse(createSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: { id: string } }[]>(Prisma.sql`
      SELECT task_block_link_save(NULL::uuid, ${b.register_key}::text, ${b.task_code}::text, ${b.enabled ?? false}::boolean, ${b.reason}::text) AS j`))[0]!.j;
  }

  async update(id: string, raw: unknown): Promise<{ id: string }> {
    await this.requireAdmin();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(updateSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: { id: string } }[]>(Prisma.sql`
      SELECT task_block_link_save(${id}::uuid, NULL::text, NULL::text, ${b.enabled}::boolean, ${b.reason}::text) AS j`))[0]!.j;
  }
}
