import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyWarehouseLimits, WAREHOUSE_LIMIT_DEFAULTS, WAREHOUSE_LIMIT_RANGES, type WarehouseLimitKey } from './warehouse-limits';
import { warehouseLimitsPutSchema } from './warehouse-limits.schema';

interface LimitsJson {
  list_cap: number;
  flow_cap: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Contract 0.15.2774: the warehouse limits, setting `warehouse.limits`. The settings doors need admin.settings. The code reads the numbers through `warehouseLimit()` in
 * ./warehouse-limits. A capped list answers `truncated` (0.15.2773) when the data has more than the cap.
 */
@Injectable()
export class WarehouseLimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('WarehouseLimits');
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
      const rows = await this.db.client.$queryRaw<{ j: LimitsJson }[]>`SELECT warehouse_limits_json() AS j`;
      if (rows[0]) applyWarehouseLimits(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.log.warn(`could not read the warehouse limits, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: LimitsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const ranges = Object.fromEntries((Object.keys(WAREHOUSE_LIMIT_DEFAULTS) as WarehouseLimitKey[]).map((k) => [k, { default: WAREHOUSE_LIMIT_DEFAULTS[k], min: WAREHOUSE_LIMIT_RANGES[k][0], max: WAREHOUSE_LIMIT_RANGES[k][1] }]));
    return { ...c, updated_by, ranges };
  }

  /** GET /settings/warehouse-limits */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>`SELECT warehouse_limits_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/warehouse-limits */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...limits } = parse(warehouseLimitsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>(Prisma.sql`
      SELECT admin_save_warehouse_limits(${JSON.stringify(limits)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
