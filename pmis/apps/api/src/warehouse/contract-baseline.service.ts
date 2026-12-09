import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';

/**
 * The switch of the one contract baseline (B1, contract 0.15.3270, migration 3270): setting warehouse.contract_baseline, Settings > Workflow > Approval levels.
 * `boq_wins` (ON by default): the contract quantity of a warehouse item is the total of its Contract Quantities (BOQ) lines when it has any; with none, the quantity
 * typed on the item. The typed quantity is never deleted. OFF: the item's own quantity as before. Nothing here changes a right.
 */
const putBody = z.object({ boq_wins: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface ContractBaselineSettings {
  boq_wins: boolean; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class ContractBaselineService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getSettings(): Promise<ContractBaselineSettings> {
    return (await this.db.tx.$queryRaw<{ r: ContractBaselineSettings }[]>(Prisma.sql`SELECT contract_baseline_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ContractBaselineSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: ContractBaselineSettings }[]>(Prisma.sql`SELECT admin_set_contract_baseline(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }
}
