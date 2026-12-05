import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const startBody = z.object({
  user_id: z.string().uuid(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface ViewAsDto {
  active: boolean;
  user: { id: string; display_name: string; employee_id: string | null } | null;
  started_at: string | null;
}

/**
 * N-092, view-as part (migration 0905): a System Admin views the workspace exactly as another user sees it, read-only.
 * Start and end change the session's view-as columns through the audited functions (viewas_start / viewas_end); the session
 * guard refuses every write while a view-as is in force, and the request transaction runs with the target's rights so every
 * read follows what the target may see.
 */
@Injectable()
export class ViewAsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  async start(auth: AuthContext, raw: unknown): Promise<ViewAsDto> {
    const b = parse(startBody, raw);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: ViewAsDto }[]>(Prisma.sql`SELECT viewas_start(${auth.session.id}::uuid, ${b.user_id}::uuid, ${b.reason}::text) AS r`);
    return rows[0]!.r;
  }

  async end(auth: AuthContext): Promise<ViewAsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ViewAsDto }[]>(Prisma.sql`SELECT viewas_end(${auth.session.id}::uuid) AS r`);
    return rows[0]!.r;
  }
}
