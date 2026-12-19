import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { ContractorPerformanceService } from '../contractors/contractor-performance.service';
import { KanbanService } from '../kanban/kanban.service';

export const IMPACT_KEYS = ['tasks.idle_alert', 'kanban.wip_limits', 'contractors.performance', 'gecol.order_warnings'] as const;
export const IMPACT_KEYS = ['tasks.idle_alert', 'kanban.wip_limits', 'contractors.performance'] as const;
const gecolCode = z.string().trim().min(1).max(60);
const gecolBody = z.object({ enabled: z.boolean(), chains: z.array(z.array(gecolCode).min(2).max(20)).max(10), billing_after: gecolCode.nullable() }).strict();
const idleBody = z.object({ enabled: z.boolean(), working_days: z.number().int().min(1).max(30) }).strict();
const request = z.object({ key: z.enum(IMPACT_KEYS), body: z.unknown() }).strict();

/**
 * setting it previews. The publish flows (workflow versions, SLA rule sets, weight sets) keep their own previews; this adds the idle-task alert, the board WIP limits, the contractor performance thresholds and the GECOL order warnings (3823).
 * Affected-preview before a risky setting is saved (migration 0941, SL-7). Read-only: it counts what the proposed value would change and writes nothing. It needs the right of the save of the
 * setting it previews. The publish flows (workflow versions, SLA rule sets, weight sets) keep their own previews; this adds the idle-task alert, the board WIP limits and the contractor performance thresholds.
 */
@Injectable()
export class SettingImpactService {
  constructor(private readonly db: DbService, private readonly kanban: KanbanService, private readonly contractors: ContractorPerformanceService) {}

  async preview(auth: AuthContext, raw: unknown): Promise<unknown> {
    const r = parse(request, raw);
    if (r.key === 'gecol.order_warnings') {
      const g = parse(gecolBody, r.body);
      const config = { enabled: g.enabled, chains: g.chains, billing_after: g.billing_after };
      try {
        const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT preview_gecol_order_warnings(${JSON.stringify(config)}::jsonb) AS r`);
        return rows[0]!.r;
      } catch (e) {
        const p = mapDbError(e);
        if (p) throw p;
        throw e;
      }
    if (r.key === 'kanban.wip_limits') return this.kanban.previewWip(auth, r.body);
    if (r.key === 'contractors.performance') return this.contractors.previewThresholds(r.body);
    const b = parse(idleBody, r.body);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT preview_idle_alert(${b.working_days}::int, ${b.enabled}::boolean) AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
