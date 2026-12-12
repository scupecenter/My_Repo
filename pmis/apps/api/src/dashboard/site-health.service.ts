import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseLimit } from "../common/cursor";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { DashboardService } from "./dashboard.service";

interface RollupRegion {
  region_id: number;
  region_name: string | null;
  region_name_ar: string | null;
  sites_total: number | null;
  score: number | null;
  band: string | null;
}

interface Rollup {
  score: number | null;
  band: string | null;
  bands: { green: number; amber: number } | null;
  components: unknown[];
  formula_version: number | null;
  draft_factors: string[];
  by_region: RollupRegion[];
  portfolio_score: number | null;
  computed_at: string;
}

interface RecordRow {
  score: number;
  band: string;
  previous_score: number | null;
  previous_band: string | null;
  direction: string;
  delta: number | null;
  computed_at: Date;
}

interface HistoryRow {
  computed_date: string;
  score: number;
  band: string;
  factors: unknown;
  computed_at: Date;
}

/**
 * C5-10 (v2): health badge intelligence — score history, trend arrow, last
 * computed, and score-change alerts, for a site and for the project. One
 * source, one number: the current score is always the dashboard rollup's own
 * (DashboardService.health, M5-6); this service only records the daily
 * snapshot of that number (on read — no scheduler, no background job) and
 * serves the history and the move against the previous day. A site's score
 * is its region's score: the rollup has no per-site score, so the site trend
 * is the region trend for that site, and the region row is recorded with it.
 */
@Injectable()
export class SiteHealthService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dashboard: DashboardService,
  ) {}

  private async rollup(auth: AuthContext): Promise<Rollup> {
    const h = (await this.dashboard.health(auth, {})) as unknown as Rollup;
    return h;
  }

  private async site(auth: AuthContext, siteId: string) {
    const id = parse(uuidSchema, siteId);
    const rows = await this.db.tx.$queryRaw<
      { id: string; site_code: string; name: string; region_id: number | null }[]
    >(Prisma.sql`SELECT id::text AS id, site_code, name, region_id FROM sites WHERE id = ${id}::uuid`);
    const s = rows[0];
    if (!s) throw problems.notFound("The site does not exist.");
    if (s.region_id !== null) {
      const regions = await this.access.regions("sites", "view");
      if (regions !== null && !regions.includes(s.region_id)) {
        throw problems.notFound("The site does not exist.");
      }
    }
    return s;
  }

  /** GET /dashboard/site-health/:site_id/trend */
  async siteTrend(auth: AuthContext, siteId: string) {
    const s = await this.site(auth, siteId);
    const h = await this.rollup(auth);
    const region = h.by_region.find((r) => r.region_id === s.region_id);
    const score = region?.score ?? null;
    const band = region?.band ?? null;
    if (score === null || band === null || s.region_id === null) {
      const prev = await this.db.tx.$queryRaw<{ score: number; band: string }[]>(
        Prisma.sql`SELECT score, band FROM site_health_history WHERE site_id = ${s.id}::uuid AND computed_date < CURRENT_DATE ORDER BY computed_date DESC LIMIT 1`,
      );
      return {
        site_id: s.id,
        site_code: s.site_code,
        name: s.name,
        region_id: s.region_id,
        score: null,
        band: null,
        bands: h.bands,
        components: [],
        previous_score: prev[0]?.score ?? null,
        previous_band: prev[0]?.band ?? null,
        direction: "none",
        delta: null,
        computed_at: h.computed_at,
        alert: { sent: false, reason: "no_score" },
      };
    }
    const rec = await this.db.tx.$queryRaw<RecordRow[]>(Prisma.sql`
      SELECT (j->>'score')::int AS score, j->>'band' AS band,
        (j->>'previous_score')::int AS previous_score, j->>'previous_band' AS previous_band,
        j->>'direction' AS direction, (j->>'delta')::int AS delta,
        (j->>'computed_at')::timestamptz AS computed_at
      FROM site_health_record(${s.id}::uuid, ${s.region_id}::int, ${score}::int, ${band}::text,
        ${JSON.stringify(h.components)}::jsonb, ${h.computed_at}::timestamptz) AS j`);
    const r = rec[0]!;
    const alert = await this.db.tx.$queryRaw<{ j: { sent: boolean; reason?: string; recipients?: number; notified?: number } }[]>(Prisma.sql`
      SELECT health_score_alert_check(${s.id}::uuid, ${s.region_id}::int, ${score}::int, ${band}::text,
        ${r.previous_score}::int, ${r.previous_band}::text, ${h.computed_at}::timestamptz) AS j`);
    return {
      site_id: s.id,
      site_code: s.site_code,
      name: s.name,
      region_id: s.region_id,
      score: r.score,
      band: r.band,
      bands: h.bands,
      components: h.components,
      previous_score: r.previous_score,
      previous_band: r.previous_band,
      direction: r.direction,
      delta: r.delta,
      computed_at: r.computed_at,
      alert: alert[0]!.j,
    };
  }

  /** GET /dashboard/site-health/:site_id/history */
  async siteHistory(auth: AuthContext, siteId: string, q: Record<string, unknown>) {
    const s = await this.site(auth, siteId);
    const limit = parseLimit(oneParam(q, "limit"));
    const rows = await this.db.tx.$queryRaw<{ j: HistoryRow[] }[]>(Prisma.sql`
      SELECT site_health_history_json(${s.id}::uuid, ${limit}::int) AS j`);
    return { site_id: s.id, site_code: s.site_code, name: s.name, region_id: s.region_id, history: rows[0]!.j ?? [] };
  }

  /** GET /dashboard/project-health/trend */
  async projectTrend(auth: AuthContext) {
    const h = await this.rollup(auth);
    const score = h.score;
    const band = h.band;
    if (score === null || band === null) {
      const prev = await this.db.tx.$queryRaw<{ score: number; band: string }[]>(
        Prisma.sql`SELECT score, band FROM project_health_history WHERE project_key = 'project' AND computed_date < CURRENT_DATE ORDER BY computed_date DESC LIMIT 1`,
      );
      return {
        project_key: "project",
        score: null,
        band: null,
        bands: h.bands,
        components: [],
        previous_score: prev[0]?.score ?? null,
        previous_band: prev[0]?.band ?? null,
        direction: "none",
        delta: null,
        computed_at: h.computed_at,
        alert: { sent: false, reason: "no_score" },
      };
    }
    const rec = await this.db.tx.$queryRaw<RecordRow[]>(Prisma.sql`
      SELECT (j->>'score')::int AS score, j->>'band' AS band,
        (j->>'previous_score')::int AS previous_score, j->>'previous_band' AS previous_band,
        j->>'direction' AS direction, (j->>'delta')::int AS delta,
        (j->>'computed_at')::timestamptz AS computed_at
      FROM project_health_record('project', ${score}::int, ${band}::text,
        ${JSON.stringify(h.components)}::jsonb, ${h.computed_at}::timestamptz) AS j`);
    const r = rec[0]!;
    const alert = await this.db.tx.$queryRaw<{ j: { sent: boolean; reason?: string; recipients?: number; notified?: number } }[]>(Prisma.sql`
      SELECT health_score_alert_check_project('project', ${score}::int, ${band}::text,
        ${r.previous_score}::int, ${r.previous_band}::text, ${h.computed_at}::timestamptz) AS j`);
    return {
      project_key: "project",
      score: r.score,
      band: r.band,
      bands: h.bands,
      components: h.components,
      previous_score: r.previous_score,
      previous_band: r.previous_band,
      direction: r.direction,
      delta: r.delta,
      computed_at: r.computed_at,
      alert: alert[0]!.j,
    };
  }

  /** GET /dashboard/project-health/history */
  async projectHistory(auth: AuthContext, q: Record<string, unknown>) {
    await this.access.requireModuleView(auth, "dashboard");
    const limit = parseLimit(oneParam(q, "limit"));
    const rows = await this.db.tx.$queryRaw<{ j: HistoryRow[] }[]>(Prisma.sql`
      SELECT project_health_history_json('project', ${limit}::int) AS j`);
    return { project_key: "project", history: rows[0]!.j ?? [] };
  }

  /** GET /dashboard/site-health/regions-trend?ids=1,2,7 */
  async regionTrends(auth: AuthContext, q: Record<string, unknown>) {
    const raw = oneParam(q, "ids");
    if (!raw) {
      throw problems.validation([{ path: "/ids", code: "required", message: "ids is a comma-separated list of region ids." }]);
    }
    const ids = raw.split(",").map((x) => Number(x.trim()));
    if (ids.length === 0 || ids.length > 50 || ids.some((n) => !Number.isInteger(n) || n < 1 || n > 99)) {
      throw problems.validation([{ path: "/ids", code: "invalid", message: "ids is 1 to 50 region ids, each 1 to 99." }]);
    }
    const h = await this.rollup(auth);
    const prev = await this.db.tx.$queryRaw<{ j: { region_id: number; previous_score: number | null; previous_band: string | null }[] }[]>(Prisma.sql`
      SELECT region_health_previous_json(${ids}::int[]) AS j`);
    const prevById = new Map((prev[0]!.j ?? []).map((p) => [p.region_id, p]));
    const rows = [];
    for (const r of h.by_region) {
      if (!ids.includes(r.region_id)) continue;
      if (r.score === null || r.band === null) {
        const p = prevById.get(r.region_id);
        rows.push({
          region_id: r.region_id,
          region_name: r.region_name,
          region_name_ar: r.region_name_ar,
          sites_total: r.sites_total,
          score: null,
          band: null,
          previous_score: p?.previous_score ?? null,
          previous_band: p?.previous_band ?? null,
          direction: "none",
          delta: null,
          computed_at: h.computed_at,
        });
        continue;
      }
      const rec = await this.db.tx.$queryRaw<RecordRow[]>(Prisma.sql`
        SELECT (j->>'score')::int AS score, j->>'band' AS band,
          (j->>'previous_score')::int AS previous_score, j->>'previous_band' AS previous_band,
          j->>'direction' AS direction, (j->>'delta')::int AS delta,
          (j->>'computed_at')::timestamptz AS computed_at
        FROM region_health_record(${r.region_id}::int, ${r.score}::int, ${r.band}::text, ${h.computed_at}::timestamptz) AS j`);
      const x = rec[0]!;
      rows.push({
        region_id: r.region_id,
        region_name: r.region_name,
        region_name_ar: r.region_name_ar,
        sites_total: r.sites_total,
        score: x.score,
        band: x.band,
        previous_score: x.previous_score,
        previous_band: x.previous_band,
        direction: x.direction,
        delta: x.delta,
        computed_at: x.computed_at,
      });
    }
    return { regions: rows, computed_at: h.computed_at };
  }
}
