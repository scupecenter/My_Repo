import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

/** Assignment rules (0.15.1495, migration 9443): who a level opens to when a rule matches. System Admin only; the database judges it and checks nothing is widened. */
@Injectable()
export class AssignmentRulesService {
  constructor(private readonly db: DbService) {}

  list(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT assignment_rules_json() AS j`);
  }

  create(body: unknown): Promise<unknown> {
    return this.call(Prisma.sql`SELECT assignment_rule_save(NULL::uuid, NULL::integer, ${JSON.stringify(body ?? null)}::jsonb) AS j`);
  }

  update(id: string, ifMatch: string | undefined, body: unknown): Promise<unknown> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const version = parseIfMatch(ifMatch);
    return this.call(Prisma.sql`SELECT assignment_rule_save(${id}::uuid, ${version}::integer, ${JSON.stringify(body ?? null)}::jsonb) AS j`);
  }

  /** 0.15.827 (migration 9444): the guarded `dispatch.skills` setting with its version. */
  skills(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT dispatch_skills_state() AS j`);
  }

  saveSkills(ifMatch: string | undefined, body: unknown): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    return this.call(Prisma.sql`SELECT admin_set_dispatch_skills(${JSON.stringify(body ?? null)}::jsonb, NULL::text, ${version}::integer) AS j`);
  }

  suggestTask(taskId: string, kind: string | undefined): Promise<unknown> {
    if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw problems.notFound();
    if (!kind || !['entry', 'review', 'approve'].includes(kind)) {
      throw problems.badRequest('The `kind` query is required: entry, review or approve.');
    }
    return this.call(Prisma.sql`SELECT assign_suggest_task(${taskId}::uuid, ${kind}) AS j`);
  }

  suggestRecord(recordId: string, kind: string | undefined): Promise<unknown> {
    if (!/^[0-9a-f-]{36}$/i.test(recordId)) throw problems.notFound();
    if (!kind || !['entry', 'review', 'approve'].includes(kind)) {
      throw problems.badRequest('The `kind` query is required: entry, review or approve.');
    }
    return this.call(Prisma.sql`SELECT assign_suggest_record(${recordId}::uuid, ${kind}) AS j`);
  }

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
