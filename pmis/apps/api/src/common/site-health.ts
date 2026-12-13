/**
 * ENG-19 (contract 0.15.4918): the site health, shared by the sites board (kanban) and the region rollup of the
 * dashboard — the worst colour of the enabled site-health contexts of the shared thresholds store over the site's open
 * current-stage tasks (late against the due date, SLA breaches, missing mandatory documents) and its open snags.
 * Every consumer measures the same thing through this one file; a context colours only while enabled.
 */
import { Prisma } from '../generated/prisma/client';
import { ragColour, type RagDirection, type RagTone } from './rag';

export interface SiteHealthTimingRow {
  id: string; worst: number | null; at_l1: bigint; at_l2: bigint; late: bigint; open_total: bigint; due_late: bigint; slots_required: bigint; slots_filled: bigint;
}
interface SiteCtx { green: number; amber: number; direction: RagDirection }
export interface SiteHealthInputs {
  tm: Map<string, SiteHealthTimingRow>;
  snagsOf: Map<string, number>;
  ctxTasks: SiteCtx | null;
  ctxSnags: SiteCtx | null;
  ctxDocs: SiteCtx | null;
  ctxSla: SiteCtx | null;
  healthOn: boolean;
}

type Tx = { $queryRaw: <T>(query: Prisma.Sql) => Promise<T> };

export interface SiteHealthContexts {
  ctxTasks: SiteCtx | null;
  ctxSnags: SiteCtx | null;
  ctxDocs: SiteCtx | null;
  ctxSla: SiteCtx | null;
  healthOn: boolean;
}

/** The enabled site-health contexts of one rag_contexts_resolved() answer; healthOn is false while every one of them is off (the seeded default). */
export function siteHealthContexts(resolved: unknown): SiteHealthContexts {
  const siteCtx = (Array.isArray(resolved) ? resolved : []) as { code?: unknown; enabled?: unknown; green?: unknown; amber?: unknown; direction?: unknown }[];
  const ctxOf = (code: string): SiteCtx | null => {
    const c = siteCtx.find((x) => x.code === code);
    return c && c.enabled === true && typeof c.green === 'number' && typeof c.amber === 'number' && (c.direction === 'higher' || c.direction === 'lower')
      ? { green: c.green, amber: c.amber, direction: c.direction }
      : null;
  };
  const ctxTasks = ctxOf('site_tasks_late_pct');
  const ctxSnags = ctxOf('site_open_snags');
  const ctxDocs = ctxOf('site_docs_missing_pct');
  const ctxSla = ctxOf('site_sla_breach_pct');
  return { ctxTasks, ctxSnags, ctxDocs, ctxSla, healthOn: !!(ctxTasks || ctxSnags || ctxDocs || ctxSla) };
}

/**
 * The timing of the open current-stage tasks of each site, its open snags and the enabled site-health contexts.
 * The contexts are read first (or taken from `resolved`, a rag_contexts_resolved() answer the caller already has).
 * The snag query only feeds the health colour, so it does not run while every context is off. The timing query also
 * feeds the sites board (SLA colour, at_l1/at_l2, late count), so it always runs there; a caller that only needs the
 * health colour (`healthOnly`, the dashboard region rollup) skips it too while off — on 1000 sites that discarded
 * work was most of the dashboard time over its 2 s budget (nightly 2026-12-13).
 */
export async function fetchSiteHealthInputs(tx: Tx, open: { id: string; col: string }[], resolved?: unknown, opts?: { healthOnly?: boolean }): Promise<SiteHealthInputs> {
  const contexts = siteHealthContexts(resolved !== undefined ? resolved : (await tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT rag_contexts_resolved() AS j`))[0]?.j);
  if (!contexts.healthOn && opts?.healthOnly) return { tm: new Map(), snagsOf: new Map(), ...contexts };
  const timing = open.length ? await tx.$queryRaw<SiteHealthTimingRow[]>(Prisma.sql`
    WITH cur AS (SELECT * FROM unnest(${open.map((r) => r.id)}::uuid[], ${open.map((r) => r.col)}::text[]) AS c(site_id, col)),
    ot AS (
      SELECT c.site_id, ot.id AS task_id, ot.state::text AS state, ot.due_date, ot.sla_start_date, r.calendar_id, r.min_working_days, r.max_working_days, (r.id IS NOT NULL) AS has_rule
      FROM cur c
      JOIN task_instances ot ON ot.site_id = c.site_id AND ot.state IN ('open', 'entry', 'in_review', 'in_approval')
      JOIN task_definitions otd ON otd.id = ot.task_def_id JOIN stage_definitions ost ON ost.id = otd.stage_id AND ost.code = c.col
      LEFT JOIN sla_rules r ON r.id = ot.sla_rule_id
    ), el AS (
      -- the elapsed working days once per (start day, calendar)
      SELECT k.sla_start_date, k.calendar_id, cal_workdays_between(k.sla_start_date, cal_today(), k.calendar_id) AS n
      FROM (SELECT DISTINCT sla_start_date, calendar_id FROM ot WHERE has_rule AND sla_start_date IS NOT NULL) k
    ), x AS (
      SELECT ot.site_id, ot.task_id, ot.state, ot.due_date,
        CASE WHEN el.n IS NULL THEN NULL ELSE sla_colour(el.n, ot.min_working_days, ot.max_working_days) END AS colour
      FROM ot LEFT JOIN el ON ot.has_rule AND el.sla_start_date = ot.sla_start_date AND el.calendar_id IS NOT DISTINCT FROM ot.calendar_id
    ), docs AS (
      -- the mandatory document slots of the same tasks (the task-view rule: required = not not_required, filled = uploaded or beyond)
      SELECT x.site_id, count(ds.id) FILTER (WHERE ds.status::text <> 'not_required') AS required,
        count(ds.id) FILTER (WHERE ds.status::text IN ('uploaded', 'in_review', 'approved')) AS filled
      FROM x JOIN document_slots ds ON ds.task_id = x.task_id JOIN document_types dt ON dt.id = ds.doc_type_id AND dt.is_mandatory
      GROUP BY x.site_id
    )
    SELECT x.site_id::text AS id, max(CASE colour WHEN 'red' THEN 3 WHEN 'amber' THEN 2 WHEN 'green' THEN 1 END) AS worst,
      count(*) FILTER (WHERE state IN ('open', 'entry')) AS at_l1, count(*) FILTER (WHERE state IN ('in_review', 'in_approval')) AS at_l2,
      count(*) FILTER (WHERE colour = 'red') AS late,
      count(*) AS open_total,
      count(*) FILTER (WHERE x.due_date IS NOT NULL AND x.due_date < cal_today()) AS due_late,
      coalesce(max(d.required), 0) AS slots_required, coalesce(max(d.filled), 0) AS slots_filled
    FROM x LEFT JOIN docs d ON d.site_id = x.site_id GROUP BY x.site_id`) : [];
  // the open snags of the sites (the dashboard quality rule: open, fix_uploaded, in_review)
  const snagRows = contexts.healthOn && open.length ? await tx.$queryRaw<{ id: string; open: bigint }[]>(Prisma.sql`
    SELECT sn.site_id::text AS id, count(*) AS open FROM snags sn
    WHERE sn.site_id = ANY(${open.map((r) => r.id)}::uuid[]) AND sn.status::text IN ('open', 'fix_uploaded', 'in_review')
    GROUP BY 1`) : [];
  return {
    tm: new Map(timing.map((x) => [x.id, x])),
    snagsOf: new Map(snagRows.map((x) => [x.id, Number(x.open)])),
    ...contexts,
  };
}

const RANK: Record<RagTone, number> = { none: 0, green: 1, amber: 2, red: 3 };

/** The health of one site from the shared inputs: the worst enabled colour; null while every context is off. */
export function siteHealthOf(h: SiteHealthInputs, siteId: string): 'green' | 'amber' | 'red' | null {
  if (!h.healthOn) return null;
  const x = h.tm.get(siteId);
  const pct = (part: number, total: number): number | null => (total > 0 ? Math.round((part * 1000) / total) / 10 : null);
  const tone = (ctx: SiteCtx | null, value: number | null): RagTone =>
    ctx === null || value === null ? 'none' : ragColour(value, ctx.green, ctx.amber, ctx.direction);
  // a site with no open task in its column still has a health when its snags colour it
  const openTotal = Number(x?.open_total ?? 0);
  const required = Number(x?.slots_required ?? 0);
  const tones = [
    tone(h.ctxTasks, x ? pct(Number(x.due_late), openTotal) : null),
    tone(h.ctxSnags, h.snagsOf.get(siteId) ?? 0),
    tone(h.ctxDocs, required > 0 ? pct(required - Number(x!.slots_filled), required) : null),
    tone(h.ctxSla, x ? pct(Number(x.late), openTotal) : null),
  ];
  let worst: RagTone = 'none';
  for (const t of tones) if (RANK[t] > RANK[worst]) worst = t;
  return worst === 'none' ? null : worst;
}
