import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyDashThresholds, DASH_THRESHOLD_DEFAULTS, DASH_THRESHOLD_RANGES, type DashThresholdKey } from './dashboard-thresholds';
import { dashThresholdsPutSchema } from './dashboard-thresholds.schema';

interface ThresholdsJson {
  stale_days: number;
  due_soon_days: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Settings review item 1 (contract 0.15.2780): the dashboard thresholds, setting `dashboard.thresholds`. The settings doors need admin.settings. The dashboard rules read the numbers
 * through `dashThreshold()` in ./dashboard-thresholds.
 */
@Injectable()
export class DashboardThresholdsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('DashboardThresholds');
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

  /** Reads the effective thresholds outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      // calc_setting needs no signed-in actor; a missing setting is {} and the defaults apply.
      const rows = await this.db.client.$queryRaw<{ j: Record<string, unknown> | null }[]>`SELECT calc_setting('dashboard.thresholds', '{}'::jsonb) AS j`;
      applyDashThresholds(rows[0]?.j ?? {});
    } catch (e) {
      this.log.warn(`could not read the dashboard thresholds, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: ThresholdsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const ranges = Object.fromEntries((Object.keys(DASH_THRESHOLD_DEFAULTS) as DashThresholdKey[]).map((k) => [k, { default: DASH_THRESHOLD_DEFAULTS[k], min: DASH_THRESHOLD_RANGES[k][0], max: DASH_THRESHOLD_RANGES[k][1] }]));
    return { ...c, updated_by, ranges };
  }

  /** GET /settings/dashboard-thresholds */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: ThresholdsJson }[]>`SELECT dashboard_thresholds_get() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard-thresholds */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...values } = parse(dashThresholdsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ThresholdsJson }[]>(Prisma.sql`
      SELECT admin_save_dashboard_thresholds(${JSON.stringify(values)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
