import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';

/**
 * The switch of the invoice match rule (I2, contract 0.15.3290, migration 3290): setting finance.invoice_match, Settings > Screens > Finance hub. `block_approval`
 * (OFF by default): when ON, approving an invoice is refused while its invoice-receipt match (I1) says over_billed beyond the tolerance. The tolerance is the existing
 * finance_hub.match_tolerance_pct. OFF: the match only warns. Nothing here changes a right.
 */
const putBody = z.object({ block_approval: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface InvoiceMatchRuleSettings {
  block_approval: boolean; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class InvoiceMatchRuleService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getSettings(): Promise<InvoiceMatchRuleSettings> {
    return (await this.db.tx.$queryRaw<{ r: InvoiceMatchRuleSettings }[]>(Prisma.sql`SELECT invoice_match_rule_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<InvoiceMatchRuleSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: InvoiceMatchRuleSettings }[]>(Prisma.sql`SELECT admin_set_invoice_match_rule(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }
}
