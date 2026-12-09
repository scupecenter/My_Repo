import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyWorkloadLimits, WORKLOAD_LIMIT_DEFAULTS, WORKLOAD_LIMIT_RANGES, type WorkloadLimitKey } from './workload-limits';
import { workloadLimitsPutSchema } from './workload-limits.schema';

interface ThresholdsJson {
  open_per_person: number;
  late_per_person: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Links and relations gap 36 (contract 0.15.4132): the workload limits, setting `workload.limits`. The settings doors need admin.settings. The workload view reads the numbers
 * through `workloadLimit()` in ./workload-limits.
 */
@Injectable()
export class WorkloadLimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('WorkloadLimits');
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the effective limits outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      // calc_setting needs no signed-in actor; a missing setting is {} and the defaults apply.
      const rows = await this.db.client.$queryRaw<{ j: Record<string, unknown> | null }[]>`SELECT calc_setting('workload.limits', '{}'::jsonb) AS j`;
      applyWorkloadLimits(rows[0]?.j ?? {});
    } catch (e) {
      this.log.warn(`could not read the workload limits, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: ThresholdsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const ranges = Object.fromEntries((Object.keys(WORKLOAD_LIMIT_DEFAULTS) as WorkloadLimitKey[]).map((k) => [k, { default: WORKLOAD_LIMIT_DEFAULTS[k], min: WORKLOAD_LIMIT_RANGES[k][0], max: WORKLOAD_LIMIT_RANGES[k][1] }]));
    return { ...c, updated_by, ranges };
  }

  /** GET /settings/workload-limits */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: ThresholdsJson }[]>`SELECT workload_limits_get() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/workload-limits */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...values } = parse(workloadLimitsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ThresholdsJson }[]>(Prisma.sql`
      SELECT admin_save_workload_limits(${JSON.stringify(values)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
