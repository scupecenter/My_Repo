import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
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
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface MfaAdminsJson {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Two-factor required for System Admin accounts (S-1 of the security review, migration 3011, contract `settings`):
 * the guarded setting security.mfa_admins. System Admin only; the write needs a reason, step-up and If-Match and is
 * audited (admin_set_mfa_admins). Off in the database so an upgrade changes nothing; the installer turns it on by
 * default on a fresh install. The check itself runs in auth_mfa_required (0143+3011).
 */
@Injectable()
export class MfaAdminsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin changes the two-factor policy.' });
  }

  /** GET /settings/mfa-admins */
  async get(): Promise<MfaAdminsJson> {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: MfaAdminsJson }[]>(Prisma.sql`SELECT mfa_admins_state() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/mfa-admins */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MfaAdminsJson> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: MfaAdminsJson }[]>(Prisma.sql`
      SELECT admin_set_mfa_admins(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
