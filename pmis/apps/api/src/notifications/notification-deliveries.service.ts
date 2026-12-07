import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { RegistersService } from '../registers/registers.service';

const querySchema = z.object({
  channel: z.enum(['in_app', 'push', 'mail', 'webhook']).optional(),
  status: z.enum(['queued', 'sent', 'failed', 'skipped']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();

/** U-04 (contract 0.15.4430): did a notification reach the person, per channel. Read only; the rows are written by database triggers and the senders. */
@Injectable()
export class NotificationDeliveriesService {
  constructor(private readonly registers: RegistersService) {}

  list(auth: AuthContext, query: unknown): Promise<Record<string, unknown>> {
    const q = parse(querySchema, query ?? {});
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT notification_deliveries_json(${q.channel ?? null}::text, ${q.status ?? null}::text, ${q.limit ?? 50}::int) AS r`);
  }
}
