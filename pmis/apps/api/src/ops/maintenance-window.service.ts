import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  starts_at: z.string().datetime({ offset: true }).nullable(),
  ends_at: z.string().datetime({ offset: true }).nullable(),
  text_en: z.string().max(200),
  text_ar: z.string().max(200),
  announce: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface MaintenanceWindowDto {
  starts_at: string | null;
  ends_at: string | null;
  text_en: string;
  text_ar: string;
  show: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * N-108, announce part (migration 0894): the scheduled maintenance window. Every signed-in user reads it (the banner on
 * every screen shows while `show` is true); only a System Admin changes it, with a reason, a step-up and If-Match, audited
 * (maintenance_window_update). When the admin asks for the announcement, it goes through the existing ann_send to everyone, so
 * the Announcements screen shows it like any other. No sign-in block here: that is a separate change with its own switch.
 */
@Injectable()
export class MaintenanceWindowService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async one(sql: Prisma.Sql): Promise<MaintenanceWindowDto> {
    const rows = await this.db.tx.$queryRaw<{ r: MaintenanceWindowDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<MaintenanceWindowDto> {
    return this.one(Prisma.sql`SELECT maintenance_window_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MaintenanceWindowDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const r = await this.one(Prisma.sql`SELECT admin_set_maintenance_window(${b.starts_at}::timestamptz, ${b.ends_at}::timestamptz,
      ${b.text_en}::text, ${b.text_ar}::text, ${b.reason}::text, ${etag}::int) AS r`);
    if (b.announce && r.starts_at && r.ends_at) {
      const title = b.text_en.trim() || 'Scheduled maintenance';
      const bodyEn = `${b.text_en.trim() || 'The workspace is down for maintenance.'} From ${r.starts_at} to ${r.ends_at}.`;
      const bodyAr = `${b.text_ar.trim() || 'تتوقف منصة العمل عن العمل للصيانة.'} من ${r.starts_at} إلى ${r.ends_at}.`;
      // ann_send refuses non-admins itself; a System Admin just passed the door above.
      await this.db.tx.$queryRaw`SELECT ann_send(${title}::text, ${`${bodyEn}\n\n${bodyAr}`}::text, true, NULL::uuid[], NULL::uuid[], NULL::uuid[], NULL::uuid[])`;
    }
    return r;
  }
}
