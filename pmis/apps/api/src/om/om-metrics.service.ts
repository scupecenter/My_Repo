import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';

const severityMinutes = z.object({
  critical: z.number().positive().max(100000),
  high: z.number().positive().max(100000),
  medium: z.number().positive().max(100000),
  low: z.number().positive().max(100000),
}).strict();
const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  uptime_target_pct: z.number().min(0).max(100),
  response_minutes: severityMinutes,
  resolution_minutes: severityMinutes,
  dlp_aging_days: z.array(z.number().int().positive().max(3650)).length(3)
    .refine((v) => v[0]! < v[1]! && v[1]! < v[2]!, {
      message: 'dlp_aging_days must be three increasing edges',
    }),
  ai: z.object({ can_execute: z.literal(false) }).strict(),
}).strict();
const period = z.object({
  project_id: uuidSchema,
  period_from: z.string().datetime(),
  period_to: z.string().datetime(),
}).strict().refine((v) => Date.parse(v.period_to) > Date.parse(v.period_from), {
  message: 'period_to must be after period_from',
});
const projectOnly = z.object({ project_id: uuidSchema }).strict();

/** O&M KPI/metrics (999725/999748): Uptime/MTTR/MTBF/SLA/DLP aging.
 * ONE settings key om.metrics, OFF by default, carrying the KPI report's
 * SLA targets too (no second KPI key). Exact approved formulas in
 * om_kpi_json (region report) and om_metrics_compute (project snapshot),
 * folded from #4467 into the KPI survivor; doors enforce actor + scope
 * for the report_center / reports / exports surfaces. */
@Injectable()
export class OmMetricsService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  async settings() {
    return this.door<Record<string, unknown>>(Prisma.sql`SELECT om_metrics_json() AS r`);
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Only a System Admin sets O&M metrics.',
      });
    }
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled, uptime_target_pct: b.uptime_target_pct,
      response_minutes: b.response_minutes,
      resolution_minutes: b.resolution_minutes,
      dlp_aging_days: b.dlp_aging_days, ai: b.ai,
    };
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT admin_save_om_metrics(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
  }

  async report(query: unknown) {
    const q = parse(period, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_metrics_report(${q.project_id}::uuid, ${q.period_from}::timestamptz, ${q.period_to}::timestamptz) AS r`);
  }

  async snapshot(raw: unknown) {
    const b = parse(period, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_metrics_snapshot(${b.project_id}::uuid, ${b.period_from}::timestamptz, ${b.period_to}::timestamptz) AS r`);
  }

  async snapshots(query: unknown) {
    const q = parse(projectOnly, query);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_metrics_snapshots_list(${q.project_id}::uuid) AS r`);
  }
}
