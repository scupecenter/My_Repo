import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  enabled: z.boolean(),
  days: z.number().int().min(7).max(365),
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface DormantDisableJson {
  enabled: boolean;
  days: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Dormant-account auto-disable (S-8 of the security review, migration 0909, contract `settings`): the guarded setting
 * security.dormant_disable, off by default. System Admin only; the write needs a reason, step-up and If-Match and is
 * audited (admin_set_dormant_disable). The daily job (dormant_disable_run) disables active accounts with no sign-in for
 * the configured days; break-glass accounts and System Admins are never disabled this way.
 */
@Injectable()
export class DormantDisableService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin changes the dormant-account policy.' });
  }

  /** GET /settings/dormant-disable */
  async get(): Promise<DormantDisableJson> {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: DormantDisableJson }[]>(Prisma.sql`SELECT dormant_disable_state() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/dormant-disable */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DormantDisableJson> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: DormantDisableJson }[]>(Prisma.sql`
      SELECT admin_set_dormant_disable(${b.enabled}::boolean, ${b.days}::int, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
