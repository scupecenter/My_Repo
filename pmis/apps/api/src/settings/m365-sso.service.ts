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
  config: z.object({
    enabled: z.boolean(),
    tenant_id: z.string().trim().max(100),
    issuer_template: z.string().trim().max(300),
    oidc_enabled: z.boolean(),
    saml_enabled: z.boolean(),
    scim_enabled: z.boolean(),
    jit_provision: z.boolean(),
    allowed_domains: z.array(z.string().trim().max(253)).max(50),
  }).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface M365SsoState {
  config: Record<string, unknown>;
  version: number;
  updated_at: string | null;
  can_edit: boolean;
}

/**
 * GAP2-05 (migration 8910): the Microsoft 365 / Entra ID preset (setting security.m365_sso, seeded off by 8109).
 * Read: System Admin or admin.settings view (checked in the database). Write: System Admin, reason, step-up, If-Match; audited.
 */
@Injectable()
export class M365SsoService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  async get(): Promise<M365SsoState> {
    const r = await this.db.tx.$queryRaw<{ j: M365SsoState }[]>(Prisma.sql`SELECT m365_sso_state() AS j`);
    return r[0]!.j;
  }

  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<M365SsoState> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin changes the Microsoft 365 preset.' });
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: M365SsoState }[]>(Prisma.sql`
      SELECT admin_set_m365_sso(${JSON.stringify(b.config)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
