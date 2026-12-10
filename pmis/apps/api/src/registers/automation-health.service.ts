import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { automationHealthQuerySchema } from './automation-health.schema';

/**
 * S4 (contract 0.15.1043): Settings > Data > Automation and links health. Read only: automation_health (System Admin) counts the orphan, voided and empty links and the
 * auto-fill rules that do nothing, with example records. The enforce switch of a link stays the one of the link catalogue (PUT /settings/register-links, audited);
 * the database lets it go ON only for a link with no orphan record.
 */
@Injectable()
export class AutomationHealthService {
  constructor(private readonly db: DbService) {}

  /** GET /settings/automation-health */
  async health(_auth: AuthContext, raw: unknown) {
    const q = parse(automationHealthQuerySchema, raw ?? {});
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_health(${q.limit ?? 20}::int) AS j`);
    return r[0]!.j;
  }
}
