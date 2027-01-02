import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const assignBody = z.object({
  assignee_id: z.guid().nullable(),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason,
}).strict();
const doneBody = z.object({ done: z.boolean(), reason }).strict();
const settingsBody = z.object({
  enabled: z.boolean(), notify_assignee: z.boolean(), require_due_date: z.boolean(), reason,
}).strict();

/**
 * FT-38 (migration 4286): assigned comments — a comment becomes an owned action item (assignee, due date,
 * open/done), with a my-assigned list, a notification to the assignee and an audit row per change.
 * The bar to assign is the bar to read the comment; the assignee must be able to read the record.
 */
@Injectable()
export class AssignedCommentsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT assigned_comment`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT assigned_comment`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT assigned_comment`;
      throw p;
    }
  }

  private id(v: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(v)) throw problems.notFound();
    return v;
  }

  async assign(commentId: string, raw: unknown): Promise<Json> {
    const b = parse(assignBody, raw);
    return this.door(Prisma.sql`SELECT comment_assign(${this.id(commentId)}::uuid, ${b.assignee_id}::uuid, ${b.due_on ?? null}::date, ${b.reason}::text) AS r`);
  }

  async setDone(commentId: string, raw: unknown): Promise<Json> {
    const b = parse(doneBody, raw);
    return this.door(Prisma.sql`SELECT comment_assignment_done(${this.id(commentId)}::uuid, ${b.done}::boolean, ${b.reason}::text) AS r`);
  }

  async list(q: Record<string, unknown>): Promise<Json> {
    const scope = oneParam(q, 'scope') ?? 'mine';
    const status = oneParam(q, 'status') ?? 'open';
    const limitRaw = oneParam(q, 'limit');
    const limit = limitRaw && /^[0-9]{1,6}$/.test(limitRaw) ? Number(limitRaw) : 100;
    return this.door(Prisma.sql`SELECT assigned_comments_list(${scope}::text, ${status}::text, ${limit}::int) AS r`);
  }

  async settings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT assigned_comments_state() AS r`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    return this.door(Prisma.sql`SELECT admin_set_assigned_comments(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS r`);
  }
}
