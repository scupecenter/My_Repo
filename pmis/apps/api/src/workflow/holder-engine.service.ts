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
 * The switch of the one holder engine (ENG-22, contract 0.15.2970, migration 2970): setting workflow.holder_engine, Settings > Workflow. `shared` (OFF by
 * default): task holders (`wf_eligible`) come from the one expansion that registers, snags and the daily plan use. OFF keeps the old body unchanged. ON is
 * refused while the two give a different set of holders on any open task. Nothing here widens a right.
 */
const putBody = z.object({ shared: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface HolderEngineSettings {
  shared: boolean; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class HolderEngineService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getSettings(): Promise<HolderEngineSettings> {
    return (await this.db.tx.$queryRaw<{ r: HolderEngineSettings }[]>(Prisma.sql`SELECT holder_engine_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<HolderEngineSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: HolderEngineSettings }[]>(Prisma.sql`SELECT admin_set_holder_engine(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }
}

