import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';
import { parse } from '../common/zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { applyLimits } from '../common/ops-limits';
import { applyAiOperatorLockSettings } from '../common/operator-lock';
import { applyDashboardCacheTtl } from '../dashboard/dashboard-cache.service';

const putBody = z.object({
  values: z.record(z.string(), z.number()),
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface OpsLimitItem {
  key: string;
  group: 'sessions' | 'rows' | 'exports' | 'media' | 'registers' | 'rates' | 'system' | 'security';
  unit: 'hours' | 'seconds' | 'rows' | 'sites' | 'entries' | 'attempts' | 'per_minute' | 'switch' | 'registers' | 'sessions' | 'days' | 'characters' | 'minutes';
  default: number;
  min: number;
  max: number;
  value: number;
  is_default: boolean;
  /** Volume limit (item 20): 0 removes it, max is the raisable ceiling. */
  removable?: boolean;
}

export interface OpsLimitsDto {
  items: OpsLimitItem[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Operational limits (migration 0402, setting ops.limits). Every signed-in user reads the state; only a System Admin changes it, with a reason, a step-up and If-Match,
 * and the database audits it (ops_limits_update). The code reads the numbers through `limit()` in ./ops-limits, kept fresh here.
 */
@Injectable()
export class OpsLimitsService extends RefreshingSettingService {
  constructor(db: DbService, private readonly stepUp: StepUpService, private readonly access: AccessService) {
    super(db, 'OpsLimits');
  }

  /** Reads the effective limits outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ r: { values: Record<string, unknown>; explicit: string[] } }[]>`SELECT ops_limits_public() AS r`;
      const r = rows[0]?.r;
      if (r) applyLimits(r.values, r.explicit);
      // The AI operator lock rides the same refresh: registry key
      // ai.actions.operator_lock, consumed by aiActionsEnvLock().
      const lock = await this.db.client.$queryRaw<{ v: unknown }[]>`
        SELECT calc_setting('ai.actions.operator_lock', '{}'::jsonb) AS v`;
      if (lock[0]) applyAiOperatorLockSettings(lock[0].v);
      // Dashboard cache TTL rides the same refresh: registry key
      // dashboard.cache_ttl_ms, consumed by DashboardCacheService.
      const ttl = await this.db.client.$queryRaw<{ v: unknown }[]>`
        SELECT calc_setting('dashboard.cache_ttl_ms', '{"ttl_ms": 30000}'::jsonb) AS v`;
      if (ttl[0]) applyDashboardCacheTtl(ttl[0].v);
    } catch (e) {
      this.warnKeep(e, 'the limits');
    }
  }

  private async one(sql: Prisma.Sql): Promise<OpsLimitsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: OpsLimitsDto }[]>(sql);
    return rows[0]!.r;
  }

  /** GET /settings/ops-limits (a security settings page: admins and allowed roles only, N-050) */
  async get(): Promise<OpsLimitsDto> {
    await this.access.requireSecuritySettingsView();
    return this.one(Prisma.sql`SELECT ops_limits_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<OpsLimitsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const r = await this.one(Prisma.sql`SELECT admin_set_ops_limits(${JSON.stringify(b.values)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    void this.refresh();
    return r;
  }
}
