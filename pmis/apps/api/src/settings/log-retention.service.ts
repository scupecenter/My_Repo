import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { RegistersService } from '../registers/registers.service';

const mailRetentionSchema = z.object({ retention_days: z.number().int().min(7).max(365), reason: z.string().trim().min(3).max(1000) }).strict();

/**
 * Settings deep review item 27 (contract 0.15.3272): the retention of the non-security logs in one place (Settings > Data > Log retention). The read is
 * `log_retention_overview` (System Admin only, in SQL). The only write is the mail outbox retention (`admin_set_mail_retention`, reason, If-Match, audited);
 * the recycle bin keeps its own editor in Settings > Registers > Recycle bin and the inbox keeps Settings > Alerts > Policy. Security > Retention is untouched.
 */
@Injectable()
export class LogRetentionService {
  constructor(private readonly registers: RegistersService) {}

  overview(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT log_retention_overview() AS r`);
  }

  setMailRetention(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(mailRetentionSchema, rawBody);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT admin_set_mail_retention(${body.retention_days}::int, ${body.reason}::text, ${version}::int) AS r`);
  }
}
