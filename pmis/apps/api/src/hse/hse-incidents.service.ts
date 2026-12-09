import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ratesQuery = z.object({ from: day, to: day, group_by: z.enum(['site', 'region', 'month', 'severity', 'type']).default('month') }).strict();
const exposureQuery = z.object({ from: day, to: day }).strict();
const exposureBody = z.object({ site_id: uuidSchema, month: day, hours: z.number().min(0).max(100000000), note: z.string().trim().max(500).optional() }).strict();
const code = z.string().regex(/^[A-Za-z][A-Za-z0-9 _.-]{0,59}$/);
const settingsBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean().optional(),
  rate_base_hours: z.number().min(1).max(100000000).optional(),
  recordable_types: z.array(code).max(40).optional(),
  recordable_severities: z.array(code).max(40).optional(),
  lost_time_types: z.array(code).max(40).optional(),
  overdue_notice: z.object({ warn_days: z.number().int().min(0).max(60), repeat_days: z.number().int().min(1).max(60) }).strict().optional(),
}).strict();

interface RateRow { group_key: string; label: string; incidents: number; recordable: number; injured: number; lost_days: number; hours: string; rate: string | null }
interface ExposureRow { id: string; site_id: string; site_code: string; month: string; hours: string; note: string | null }

/**
 * N-125 (migration 2300): the HSE incident module on the Incidents & Security register of 0183. The switch is the Settings key hse.incidents (off by
 * default). Reading follows the incidents module view right and the caller's regions; writing exposure hours needs the same module's create right plus
 * data entry in the region (checked again by the database door). Settings need admin.settings.
 */
@Injectable()
export class HseIncidentsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT hse_door`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT hse_door`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT hse_door`;
      throw p;
    }
  }

  private async enabled(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ on: boolean }[]>`SELECT hse_enabled() AS "on"`;
    return r[0]?.on === true;
  }

  private async requireOn(): Promise<void> {
    if (!(await this.enabled())) throw problems.notFound('The HSE incident module is switched off in Settings.');
  }

  /** The switch and the rate settings, for the screens (read needs the incidents view right). */
  async config() {
    await this.access.requireRegions('incidents', 'view');
    const r = await this.db.tx.$queryRaw<{ v: Json | null }[]>`SELECT value AS v FROM settings WHERE key = 'hse.incidents'`;
    const v = (r[0]?.v ?? {}) as Json;
    return {
      enabled: (await this.enabled()),
      rate_base_hours: Number(v.rate_base_hours ?? 200000),
      recordable_types: (v.recordable_types as string[] | undefined) ?? [],
      recordable_severities: (v.recordable_severities as string[] | undefined) ?? [],
      lost_time_types: (v.lost_time_types as string[] | undefined) ?? [],
      overdue_notice: (v.overdue_notice as Json | undefined) ?? { warn_days: 3, repeat_days: 1 },
    };
  }

  async rates(raw: unknown) {
    await this.access.requireRegions('incidents', 'view');
    await this.requireOn();
    const q = parse(ratesQuery, raw);
    const rows = await this.db.tx.$queryRaw<RateRow[]>`SELECT * FROM hse_incident_rates(${q.from}::date, ${q.to}::date, ${q.group_by}::text)`;
    const items = rows.map((r) => ({ group_key: r.group_key, label: r.label, incidents: r.incidents, recordable: r.recordable, injured: r.injured, lost_days: r.lost_days, hours: Number(r.hours), rate: r.rate === null ? null : Number(r.rate) }));
    const cfg = await this.config();
    return { from: q.from, to: q.to, group_by: q.group_by, rate_base_hours: cfg.rate_base_hours, items };
  }

  async exposure(raw: unknown) {
    await this.access.requireRegions('incidents', 'view');
    await this.requireOn();
    const q = parse(exposureQuery, raw);
    const rows = await this.db.tx.$queryRaw<ExposureRow[]>`
      SELECT e.id::text AS id, e.site_id::text AS site_id, s.site_code AS site_code, to_char(e.month, 'YYYY-MM-DD') AS month, e.hours::text AS hours, e.note
      FROM hse_exposure_hours e JOIN sites s ON s.id = e.site_id
      WHERE e.month BETWEEN date_trunc('month', ${q.from}::date)::date AND ${q.to}::date ORDER BY e.month, s.site_code`;
    return { items: rows.map((r) => ({ id: r.id, site_id: r.site_id, site_code: r.site_code, month: r.month, hours: Number(r.hours), note: r.note })) };
  }

  async setExposure(raw: unknown) {
    await this.access.requireRegions('incidents', 'create');
    await this.requireOn();
    const b = parse(exposureBody, raw);
    const r = await this.door(Prisma.sql`SELECT jsonb_build_object('id', hse_exposure_set(${b.site_id}::uuid, ${b.month}::date, ${b.hours}::numeric, ${b.note ?? null}::text)::text) AS r`);
    return { id: r.id as string };
  }

  async removeExposure(rawId: string) {
    await this.access.requireRegions('incidents', 'delete');
    await this.requireOn();
    const id = parse(uuidSchema, rawId);
    await this.door(Prisma.sql`SELECT '{}'::jsonb AS r FROM (SELECT hse_exposure_remove(${id}::uuid)) x`);
  }

  async getSettings() {
    return this.door(Prisma.sql`SELECT hse_settings_get() AS r`);
  }

  async putSettings(_auth: AuthContext, raw: unknown, ifMatch: string | undefined) {
    const { reason, ...value } = parse(settingsBody, raw);
    const version = parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT hse_settings_set(${JSON.stringify(value)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }
}
