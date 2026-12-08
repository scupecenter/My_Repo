import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { mapDbError } from "../common/db-errors";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { DbService } from "../db/db.service";
import { configOf, type Item } from "./schedule-risk.config";
import { chanceWithin, seedOf, simulate, type RiskTask } from "./schedule-risk.simulate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface OpenRow {
  id: string; code: string; name_en: string; name_ar: string | null; state: string; planned_date: string | null;
  duration: number | null; elapsed: number | null;
}

/**
 * FT2-14 (contract 0.15.8601): Monte Carlo schedule risk of one site. Computed on demand from the open tasks, their predecessor links and the
 * calendar; nothing is stored. The reads go through the caller's session, so the regions and rights of the database apply as they do on the site page.
 */
@Injectable()
export class ScheduleRiskService {
  constructor(private readonly db: DbService) {}

  async get(siteId: string, q: Record<string, unknown>): Promise<unknown> {
    if (!UUID.test(siteId)) throw problems.notFound();
    const t = oneParam(q, "target");
    if (t !== undefined && t !== "" && (!DAY.test(t) || Number.isNaN(Date.parse(t)))) {
      throw problems.validation([{ path: "/target", code: "invalid", message: "A date as YYYY-MM-DD." }]);
    }
    try {
      // explicit scope check (BR4, P-L33, migration 9174): sites view in the site's region, not RLS alone; unknown and out of scope answer alike
      await this.db.tx.$executeRaw(Prisma.sql`SELECT schedule_risk_site_guard(${siteId}::uuid)`);
      const sites = await this.db.tx.$queryRaw<{ site_code: string; today: string }[]>(Prisma.sql`SELECT site_code, cal_today()::text AS today FROM sites WHERE id = ${siteId}::uuid`);
      const site = sites[0];
      if (!site) throw problems.notFound();
      const cfgRows = await this.db.tx.$queryRaw<{ j: { items: Item[] } }[]>(Prisma.sql`SELECT system_values_json('schedule_risk') AS j`);
      const cfg = configOf(cfgRows[0]?.j?.items ?? []);
      const base = { site_id: siteId, site_code: site.site_code, as_of: site.today, enabled: cfg.enabled, settings: cfg };
      if (!cfg.enabled) return { ...base, simulated: false, open_tasks: 0 };

      const rows = await this.db.tx.$queryRaw<OpenRow[]>(Prisma.sql`
        SELECT t.id::text AS id, d.code, d.name_en, d.name_ar, t.state::text AS state, t.planned_date::text AS planned_date,
               d.planned_duration_days AS duration,
               CASE WHEN t.actual_start IS NULL THEN NULL ELSE cal_workdays_between(t.actual_start, cal_today()) END AS elapsed
        FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id
        WHERE t.site_id = ${siteId}::uuid AND NOT t.is_na AND t.state NOT IN ('approved', 'na', 'skipped')
        ORDER BY d.code`);
      const links = await this.db.tx.$queryRaw<{ id: string; pred: string }[]>(Prisma.sql`
        SELECT t.id::text AS id, p.id::text AS pred
        FROM task_instances t
        JOIN task_predecessors tp ON tp.task_def_id = t.task_def_id
        JOIN task_instances p ON p.site_id = t.site_id AND p.task_def_id = tp.predecessor_id
        WHERE t.site_id = ${siteId}::uuid AND NOT t.is_na AND t.state NOT IN ('approved', 'na', 'skipped')
          AND NOT p.is_na AND p.state NOT IN ('approved', 'na', 'skipped')`);
      if (rows.length === 0) return { ...base, simulated: false, open_tasks: 0 };

      const predsOf = new Map<string, string[]>();
      for (const l of links) predsOf.set(l.id, [...(predsOf.get(l.id) ?? []), l.pred]);
      const tasks: RiskTask[] = rows.map((r) => {
        const planned = r.duration ?? cfg.default_duration_days;
        // a started task has only what is left of its duration, but never less than one day while it is open
        const left = r.elapsed === null ? planned : Math.max(planned > 0 ? 1 : 0, planned - Number(r.elapsed));
        return { id: r.id, days: left, preds: predsOf.get(r.id) ?? [] };
      });
      const res = simulate(tasks, { iterations: cfg.iterations, optimisticPct: cfg.optimistic_pct, pessimisticPct: cfg.pessimistic_pct, seed: seedOf(siteId) }, [50, cfg.confidence_pct, 90]);

      const plannedFinish = rows.map((r) => r.planned_date).filter((d): d is string => !!d).sort().pop() ?? null;
      const target = t || plannedFinish;
      const pctList = [...new Set([50, cfg.confidence_pct, 90])].sort((a, b) => a - b);
      const wds = [...pctList.map((p) => Math.ceil(res.finish_wd[String(p)] ?? 0)), Math.ceil(res.most_likely_wd)];
      const dates = await this.db.tx.$queryRaw<{ n: number; d: string }[]>(Prisma.sql`SELECT n, cal_add_workdays(cal_today(), n)::text AS d FROM unnest(${wds}::int[]) AS n`);
      const dateOf = (n: number): string | null => dates.find((x) => Number(x.n) === n)?.d ?? null;
      let targetWd: number | null = null;
      let chance: number | null = null;
      if (target) {
        const tw = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT cal_workdays_between(cal_today(), ${target}::date) AS n`);
        targetWd = Math.max(0, Number(tw[0]?.n ?? 0));
        chance = chanceWithin(res.sorted, targetWd);
      }
      const byId = new Map(rows.map((r) => [r.id, r]));
      const left = new Map(tasks.map((x) => [x.id, x.days]));
      return {
        ...base,
        simulated: true,
        open_tasks: rows.length,
        iterations: res.iterations,
        planned_finish: plannedFinish,
        target,
        target_wd: targetWd,
        chance_pct: chance,
        most_likely: { wd: res.most_likely_wd, date: dateOf(Math.ceil(res.most_likely_wd)) },
        percentiles: pctList.map((p) => ({ pct: p, wd: res.finish_wd[String(p)] ?? 0, date: dateOf(Math.ceil(res.finish_wd[String(p)] ?? 0)) })),
        mean_wd: res.mean_wd,
        min_wd: res.min_wd,
        max_wd: res.max_wd,
        histogram: res.histogram,
        critical: res.criticality.slice(0, 10).map((c) => {
          const r = byId.get(c.task_id)!;
          return { task_id: c.task_id, code: r.code, name_en: r.name_en, name_ar: r.name_ar, state: r.state, pct: c.pct, days_left: left.get(c.task_id) ?? 0 };
        }),
      };
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
