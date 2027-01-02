import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const setItemBody = z.object({ status: z.enum(['open', 'investigating', 'resolved']), note: z.string().min(1).max(500), version: z.number().int(), reason: z.string().min(1).max(500) });

/**
 * The M365 gap report (REP2-F1). The report is a read model: the reader
 * `m365_gap_report_json()` computes `detected` LIVE from the M365 settings and
 * the item statuses, so the page never shows a stale gap; the gaps are seeded
 * from the M365 SSO/SCIM spec and the system's live state. The status
 * workflow (open/investigating/resolved) is the same audited, step-up-gated
 * settings-edit door the rest of the settings screens use.
 */
@Injectable()
export class M365GapService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /reports/m365-gap: the gap list, the SSO state and the summary. */
  async report(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ['reports']);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT m365_gap_report_json() AS j`,
    );
    return r[0]!.j;
  }

  /** PATCH /reports/m365-gap/{key}: move a gap through the status workflow. */
  async setItem(auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const body = parse(setItemBody, raw);
    await this.db.tx.$executeRaw(
      Prisma.sql`SELECT m365_gap_item_set(${key}, ${body.status}, ${body.note}, ${body.version}, ${body.reason})`,
    );
    return this.report(auth);
  }
}
