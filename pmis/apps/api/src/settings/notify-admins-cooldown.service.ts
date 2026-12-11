import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

export interface NotifyAdminsCooldownDto {
  cooldown_minutes: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

const putBody = z.object({
  cooldown_minutes: z.number().int().min(1).max(1440),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * Settings, notify the System Admins: the cooldown between two requests (migration 9640, contract 0.15.9640).
 * The key notify_admins.cooldown_minutes is guarded since 0143; it changes only through
 * admin_set_notify_admins_cooldown_minutes. Every signed-in user reads it (the pending user's request
 * screen shows the wait). Changing it needs a System Admin or a delegate of `settings` edit for all
 * regions, a reason, a step-up and If-Match; the database checks the right again, the version, and writes
 * the audit row (notify_admins_cooldown_minutes_update, before and after).
 */
@Injectable()
export class NotifyAdminsCooldownService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  /** GET /settings/notify-admins/cooldown */
  async get(): Promise<NotifyAdminsCooldownDto> {
    const rows = await this.db.tx.$queryRaw<{ r: NotifyAdminsCooldownDto }[]>(Prisma.sql`SELECT notify_admins_cooldown_minutes_state() AS r`);
    return rows[0]!.r;
  }

  /** PUT /settings/notify-admins/cooldown */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<NotifyAdminsCooldownDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: NotifyAdminsCooldownDto }[]>(Prisma.sql`SELECT admin_set_notify_admins_cooldown_minutes(${b.cooldown_minutes}::int, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }
}
