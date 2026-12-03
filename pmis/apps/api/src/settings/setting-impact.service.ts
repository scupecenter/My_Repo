import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { ContractorPerformanceService } from '../contractors/contractor-performance.service';
import { KanbanService } from '../kanban/kanban.service';

export const IMPACT_KEYS = ['tasks.idle_alert', 'kanban.wip_limits', 'contractors.performance', 'dashboard.health_bands', 'expiry.radar'] as const;
const idleBody = z.object({ enabled: z.boolean(), working_days: z.number().int().min(1).max(30) }).strict();
const bandsBody = z.object({ green: z.number().int().min(1).max(100), amber: z.number().int().min(0).max(99) }).strict();
const radarBody = z.object({ enabled: z.boolean(), registers: z.array(z.record(z.string(), z.unknown())).max(40) }).passthrough();
const request = z.object({ key: z.enum(IMPACT_KEYS), body: z.unknown() }).strict();

/**
 * Affected-preview before a risky setting is saved (migration 0941, SL-7). Read-only: it counts what the proposed value would change and writes nothing. It needs the right of the save of the
 * setting it previews. The publish flows (workflow versions, SLA rule sets, weight sets) keep their own previews; this adds the idle-task alert, the board WIP limits and the contractor performance thresholds.
 */
@Injectable()
export class SettingImpactService {
  constructor(private readonly db: DbService, private readonly kanban: KanbanService, private readonly contractors: ContractorPerformanceService) {}

  async preview(auth: AuthContext, raw: unknown): Promise<unknown> {
    const r = parse(request, raw);
    if (r.key === 'kanban.wip_limits') return this.kanban.previewWip(auth, r.body);
    if (r.key === 'contractors.performance') return this.contractors.previewThresholds(r.body);
    if (r.key === 'dashboard.health_bands') {
      const b = parse(bandsBody, r.body);
      return this.read(Prisma.sql`SELECT preview_health_bands(${b.green}::int, ${b.amber}::int) AS r`);
    }
    if (r.key === 'expiry.radar') {
      const b = parse(radarBody, r.body);
      return this.read(Prisma.sql`SELECT preview_expiry_radar(${JSON.stringify({ enabled: b.enabled, registers: b.registers })}::jsonb) AS r`);
    }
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

  private async read(q: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(q);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
