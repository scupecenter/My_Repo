import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Report2 A6/A8/A10 + opportunity 1 (migration 9110): the automation health dashboard door
 * (automation_health_json), the email/push channel switches (OFF by default, reason + audit),
 * the one delivery retry door (outbound/mail/push) and the audit fallback list/replay.
 * System Admin only; the database doors check the rights again.
 */
const reason = z.string().trim().min(3).max(1000);
const channelsSchema = z.object({ email: z.boolean(), push: z.boolean(), reason }).strict();
const retrySchema = z.object({ kind: z.enum(['outbound', 'mail', 'push']), id: z.string().uuid(), reason }).strict();
const replaySchema = z.object({ reason }).strict();

@Injectable()
export class AutomationHealthService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages automation health.' });
  }

  private async one(sql: Prisma.Sql): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(sql))[0]!.j;
  }

  health(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT automation_health_json() AS j`);
  }

  channels(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT automation_channels_json() AS j`);
  }

  async setChannels(raw: unknown): Promise<unknown> {
    const b = parse(channelsSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_automation_channels(${b.email}::boolean, ${b.push}::boolean, ${b.reason}::text) AS j`);
  }

  async deliveryRetry(raw: unknown): Promise<unknown> {
    const b = parse(retrySchema, raw);
    return this.one(Prisma.sql`SELECT delivery_retry(${b.kind}::text, ${b.id}::uuid, ${b.reason}::text) AS j`);
  }

  auditFallback(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT audit_fallback_json() AS j`);
  }

  async replayAuditFallback(id: string, raw: unknown): Promise<unknown> {
    if (!/^[0-9]{1,18}$/.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The audit fallback id.' }]);
    const b = parse(replaySchema, raw);
    return this.one(Prisma.sql`SELECT audit_fallback_replay(${id}::bigint, ${b.reason}::text) AS j`);
  }
}
