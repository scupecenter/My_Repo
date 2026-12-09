import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  bei_min: z.number().min(0).max(1),
  lag_max_pct: z.number().min(0).max(100),
  fs_min_pct: z.number().min(0).max(100),
  card_enabled: z.boolean(),
}).strict();

interface Thresholds { bei_min: number; lag_max_pct: number; fs_min_pct: number; card_enabled: boolean }
interface HealthJson {
  thresholds: Thresholds;
  defaults: Thresholds;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Schedule health (migration 9534, 2026-11-14 features plan F9 BEI part and F11; owner defaults 2026-11-15): read-only schedule-quality
 * figures with warnings only, never official metrics. BEI is the share of baseline-due tasks that are approved; the positive lag
 * figure is the share of dependency links with lag_working_days above zero; the FS share is the share of dependency links whose
 * dep_type is FS (both from the 9528 link attributes, counted over the whole template graph). Thresholds
 * are the setting schedule.health, changed by a System Admin through admin_set_schedule_health with a reason, If-Match and audit.
 */
@Injectable()
export class ScheduleHealthService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async who(id: string | null) {
    if (!id) return null;
    const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`);
    return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
  }

  private async dto(j: HealthJson) {
    return { thresholds: j.thresholds, defaults: j.defaults, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/schedule-health */
  async getSettings() {
    const r = await this.db.tx.$queryRaw<{ j: HealthJson }[]>(Prisma.sql`SELECT schedule_health_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/schedule-health */
  async putSettings(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(putSchema, body);
    const r = await this.db.tx.$queryRaw<{ j: HealthJson }[]>(Prisma.sql`
      SELECT admin_set_schedule_health(${b.bei_min}, ${b.lag_max_pct}, ${b.fs_min_pct}, ${b.card_enabled}, ${b.reason}, ${parseIfMatch(ifMatch)}) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /dashboard/schedule-health */
  async get(auth: AuthContext, q: Query) {
    const regions = await this.access.requireRegions('dashboard', 'view');
    const regionRaw = oneParam(q, 'region_id');
    if (regionRaw !== undefined && !/^[1-7]$/.test(regionRaw)) throw new ProblemException(400, 'validation_failed', { errors: [{ path: '/region_id', code: 'invalid', message: 'region_id is 1 to 7.' }] });
    const region = regionRaw ? Number(regionRaw) : null;
    const settings = await this.getSettings();
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>`SELECT cal_today()::text AS d`)[0]!.d;
    const regionFilter = (r: number[] | null, one: number | null) =>
      one !== null ? Prisma.sql`AND t.region_id = ${one}::int` : r === null ? Prisma.empty : Prisma.sql`AND t.region_id = ANY(${r}::int[])`;
    const m = await this.db.tx.$queryRaw<{ due: bigint; due_approved: bigint }[]>(Prisma.sql`
      SELECT
        count(*) FILTER (WHERE t.baseline_date IS NOT NULL AND t.baseline_date <= ${today}::date AND NOT t.is_na AND t.state <> 'na') AS due,
        count(*) FILTER (WHERE t.baseline_date IS NOT NULL AND t.baseline_date <= ${today}::date AND NOT t.is_na AND t.state = 'approved') AS due_approved
      FROM task_instances t
      WHERE t.state <> 'na' ${regionFilter(regions, region)}`);
    // 9528 (D1/D2): the links carry dep_type and lag_working_days; they join task definitions, so they are global (no region filter).
    const links = await this.db.tx.$queryRaw<{ n: bigint; fs: bigint; lagged: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n,
        count(*) FILTER (WHERE dep_type = 'FS') AS fs,
        count(*) FILTER (WHERE lag_working_days > 0) AS lagged
      FROM task_predecessors`);
    const row = m[0]!;
    const due = Number(row.due), dueApproved = Number(row.due_approved);
    const depLinks = Number(links[0]!.n), fsLinks = Number(links[0]!.fs), laggedLinks = Number(links[0]!.lagged);
    const bei = due === 0 ? null : Math.round((dueApproved / due) * 1000) / 1000;
    const lagPct = depLinks === 0 ? null : Math.round((laggedLinks / depLinks) * 10000) / 100;
    const fsPct = depLinks === 0 ? null : Math.round((fsLinks / depLinks) * 10000) / 100;
    const th = settings.thresholds;
    const warnings: { check: string; value: number; threshold: number }[] = [];
    if (bei !== null && bei < th.bei_min) warnings.push({ check: 'bei', value: bei, threshold: th.bei_min });
    if (lagPct !== null && lagPct > th.lag_max_pct) warnings.push({ check: 'lag', value: lagPct, threshold: th.lag_max_pct });
    if (fsPct !== null && fsPct < th.fs_min_pct) warnings.push({ check: 'fs_share', value: fsPct, threshold: th.fs_min_pct });
    return {
      date: today,
      thresholds: th,
      scope: { tasks_baseline_due: due, due_approved: dueApproved, dep_links: depLinks, fs_links: fsLinks, lagged_links: laggedLinks },
      metrics: { bei, lag_pct: lagPct, fs_pct: fsPct },
      warnings,
    };
  }
}
