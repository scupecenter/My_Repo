import { offsetPage } from './list-page';
import { canOpenIntervention, effectiveMaxOpen, nextSeq, OPEN_STATUSES, type InterventionSettings } from './site-interventions';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { encodeCursor } from '../common/cursor';
import { z } from 'zod';
import { checkIfMatch, contentVersion } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parseSiteSearch, pastedSearchResult, siteScope, siteSearchCond } from '../common/site-search';
import { DbService } from '../db/db.service';
import { fetchSiteHealthInputs } from '../common/site-health';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { HAS_COORDINATES } from '../common/site-coordinates';
import { RegistersService } from '../registers/registers.service';
import { TaskSummaryDto, TaskViewService, taskSelect } from '../documents/task-view.service';
import { OverrideJson, overrideDtos } from '../workflow/override-dto';

/**
 * The stage that holds the TE PAC milestone in the default workflow (stable code, ADR 0010). The cluster progress line
 * ("6 of 9 sites at TE PAC") counts the sites of the cluster whose milestone task of this stage is approved.
 */
const TE_PAC_STAGE_CODE = 'MS7';
const SORTS = ['site_code', '-site_code', 'region', '-region', 'stage', '-stage', 'due_date', '-due_date'] as const;
export const BUCKETS = ['all', 'mine', 'late', 'waiting_approval', 'closed'] as const;
const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'];
/** The ETag of a site: its last change to the millisecond (String(Date) would keep only the second, so two edits in one second shared an ETag). */
const siteVersion = (v: unknown): number => contentVersion([v instanceof Date ? v.toISOString() : String(v)]);
const STATUSES = ['not_started', 'in_progress', 'on_hold', 'completed', 'cancelled'];
const patchSchema = z.object({ custom: z.record(z.string(), z.unknown()).refine((v) => Object.keys(v).length > 0, 'send at least one field'), reason: z.string().trim().max(2000).optional() }).strict();
/**
 * Q225 (migration 0062): a change to a site field that requires approval, proposed as Change Control drafts. Q473 (migration 0071): the identity of the site
 * (name, name_ar, latitude with longitude, region_id, cluster_code; site_code is refused by the database with the field error `immutable`) goes the same way.
 * The values are checked by the database, which answers the field errors; here only the shape is.
 */
const proposalSchema = z.object({
  custom: z.record(z.string(), z.unknown()).refine((v) => Object.keys(v).length > 0, 'send at least one field').optional(),
  identity: z.record(z.string(), z.unknown()).refine((v) => Object.keys(v).length > 0, 'send at least one field').optional(),
  reason: z.string().trim().min(1).max(2000),
}).strict().refine((b) => b.custom !== undefined || b.identity !== undefined, { message: 'send custom or identity', path: ['custom'] });

/** Migration 0088 (owner decision 2026-11-12 (2)): the direct edit of a System Admin. The values are checked by the database, which answers the field errors; here only the shape is. */
const adminEditSchema = z.object({
  reason: z.string().trim().min(3).max(2000),
  identity: z.record(z.string(), z.unknown()).optional(),
  scenario: z.string().optional(),
  scope: z.record(z.string(), z.unknown()).optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
}).strict().refine((b) => b.identity !== undefined || b.scenario !== undefined || b.scope !== undefined || b.custom !== undefined, { message: 'send at least one field', path: ['identity'] });

interface SiteRow {
  id: string;
  site_code: string;
  name: string;
  name_ar: string | null;
  region_id: number;
  cluster_code: string | null;
  delivery_scenario: string | null;
  overall_status: string;
  current_milestone_col: string | null;
  next_milestone_col: string | null;
  workflow_version: number;
  workflow_id: string;
  /** 0085: false = an "open" site (the sequencing locks do not apply). */
  workflow_locks: boolean;
  /** 0085: the missing required values of the site (site_data_gap_count). */
  data_gaps: number;
  total: bigint | null;
}

interface StageRow {
  site_id: string;
  code: string;
  seq: number;
  stream_code: string | null;
  name_en: string;
  name_ar: string | null;
  total: bigint;
  done: bigint;
  late: bigint;
  waiting: bigint;
  started: bigint;
  has_ms: boolean;
  ms_done: boolean;
  ms_na: boolean;
  ms_date: string | null;
}

interface StreamRow {
  workflow_id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  sort_order: number;
}

export interface StreamDto {
  code: string;
  name_en: string;
  name_ar: string | null;
  sort_order: number;
}

export type ViewRefDto = StreamDto;

export interface ViewDto extends ViewRefDto {
  stage_codes: string[];
  task_codes: string[];
}

export interface StreamStatusDto extends StreamDto {
  state: 'not_started' | 'in_progress' | 'done' | 'na';
  current_stage: string | null;
  done_tasks: number;
  total_tasks: number;
  late_count: number;
  milestone_date: string | null;
}

/** The O&M team is assigned (setting views.om_team_assigned, default false, Q102). Since 0030 no seeded view member depends on it (O&M membership is fixed); it only matters for members an admin marks om_assigned. */
const OM_ASSIGNED = Prisma.sql`((calc_setting('views.om_team_assigned', 'false'::jsonb) #>> '{}') = 'true')`;

/** The tasks (id, stage_id) of a view in the workflow version of the stage they are joined to: whole stages, or single tasks, as the view's members say. */
const viewTasks = (view: string): Prisma.Sql => Prisma.sql`
  SELECT vtd.id, vtd.stage_id FROM task_definitions vtd JOIN stage_definitions vst ON vst.id = vtd.stage_id
  JOIN workflow_view_members vm ON vm.workflow_id = vst.workflow_id AND vm.view_code = ${view}
    AND ((vm.member_kind = 'stage' AND vm.member_code = vst.code) OR (vm.member_kind = 'task' AND vm.member_code = vtd.code))
    AND (vm.om_assigned IS NULL OR vm.om_assigned = ${OM_ASSIGNED})
  WHERE vtd.is_active AND vst.is_active`;
/** `AND <task def column> IN (tasks of the view)`; column is an alias written in this file, never user input. */
const inView = (view: string | undefined, col: string): Prisma.Sql =>
  view ? Prisma.sql`AND ${Prisma.raw(col)} IN (SELECT v.id FROM (${viewTasks(view)}) v)` : Prisma.empty;
/** `AND st.id IN (stages that have a task of the view)`. */
const stageInView = (view: string | undefined, col = 'st.id'): Prisma.Sql =>
  view ? Prisma.sql`AND ${Prisma.raw(col)} IN (SELECT v.stage_id FROM (${viewTasks(view)}) v)` : Prisma.empty;

/** Aggregates of one stage of one site (over the tasks of a view, when given). Used for the filters and, again, for the page that is returned. */
const stageAgg = (view?: string): Prisma.Sql => Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')) AS total,
      count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved') AS done,
      count(*) FILTER (WHERE t.state NOT IN ('approved', 'na', 'skipped', 'locked') AND t.due_date < current_date) AS late,
      count(*) FILTER (WHERE t.state IN ('in_review', 'in_approval')) AS waiting,
      count(*) FILTER (WHERE t.state IN ('entry', 'in_review', 'in_approval', 'approved')) AS started,
      coalesce(bool_or(td.is_milestone_task), false) AS has_ms,
      coalesce(bool_or(td.is_milestone_task AND t.state = 'approved'), false) AS ms_done,
      coalesce(bool_or(td.is_milestone_task AND (t.state IN ('na', 'skipped') OR t.is_na)), false) AS ms_na,
      (max(t.actual_date) FILTER (WHERE td.is_milestone_task AND t.state = 'approved'))::text AS ms_date,
      min(t.due_date) FILTER (WHERE t.state NOT IN ('approved', 'na', 'skipped')) AS next_due
    FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id
    WHERE t.site_id = s.id AND td.stage_id = st.id ${inView(view, 'td.id')}
  ) a ON true`;

const stageDone = (r: StageRow): boolean => r.ms_done || (!r.has_ms && Number(r.total) > 0 && Number(r.done) >= Number(r.total));
const stageNa = (r: StageRow): boolean => (r.has_ms && r.ms_na && !r.ms_done) || (!r.has_ms && Number(r.total) === 0);

/**
 * The per-site stage summary the stage, mine, late, waiting and closed filters read: `flags` (one row per active stage of a site, with its task counts) and
 * `ss` (one row per site: the current stage, late and waiting counts, next due date), over a CTE `vis` of sites (columns s.id and s.workflow_version_id).
 * Shared by GET /sites and GET /site-master/{menu}/rows (0.15.50), so the two lists mean the same by "stage", "mine" and "late".
 */
export const siteStageCtes = (stream?: string, view?: string): Prisma.Sql => Prisma.sql`flags AS (
        SELECT s.id AS site_id, st.code, st.seq, a.late, a.waiting, a.next_due,
          (a.ms_done OR (NOT a.has_ms AND a.total > 0 AND a.done >= a.total)) AS is_done,
          ((a.has_ms AND a.ms_na AND NOT a.ms_done) OR (NOT a.has_ms AND a.total = 0)) AS is_na
        FROM vis AS s
        JOIN stage_definitions st ON st.workflow_id = s.workflow_version_id AND st.is_active ${stream ? Prisma.sql`AND st.stream_code = ${stream}` : Prisma.empty} ${stageInView(view)}
        ${stageAgg(view)}
      ), ss AS (
        SELECT site_id, (array_agg(code ORDER BY seq) FILTER (WHERE NOT is_done AND NOT is_na))[1] AS cur_stage,
          (array_agg(seq ORDER BY seq) FILTER (WHERE NOT is_done AND NOT is_na))[1] AS cur_seq,
          sum(late) AS late, sum(waiting) AS waiting, min(next_due) AS next_due,
          bool_and(is_done OR is_na) AS all_done, bool_or(NOT is_na) AS has_work
        FROM flags GROUP BY site_id
      )`;

export interface SiteStageFilter { stageCode?: string; bucket: string; stream?: string; view?: string }

/** The conditions of the stage and bucket filters on `vis` and `ss` (see siteStageCtes); empty when neither filter is set. `mine` is the caller's own open work. */
function siteStageConds(userId: string, f: SiteStageFilter): Prisma.Sql[] {
  const { stageCode, bucket, stream, view } = f;
  const out: Prisma.Sql[] = [];
  if (stageCode) out.push(Prisma.sql`ss.cur_stage = ${stageCode}`);
  if (bucket === 'late') out.push(Prisma.sql`coalesce(ss.late, 0) > 0`);
  else if (bucket === 'waiting_approval') out.push(Prisma.sql`coalesce(ss.waiting, 0) > 0`);
  else if (bucket === 'closed') out.push(Prisma.sql`(vis.overall_status = 'completed' OR (coalesce(ss.all_done, false) AND coalesce(ss.has_work, false)))`);
  else if (bucket === 'mine') {
    out.push(Prisma.sql`EXISTS (SELECT 1 FROM task_instances tt JOIN task_definitions tdd ON tdd.id = tt.task_def_id JOIN stage_definitions stt ON stt.id = tdd.stage_id
      WHERE tt.site_id = vis.id AND tt.state IN ('open', 'entry', 'in_review', 'in_approval') ${stream ? Prisma.sql`AND stt.stream_code = ${stream}` : Prisma.empty} ${inView(view, 'tdd.id')}
      AND (tt.ball_in_court_user_id = ${userId}::uuid OR wf_is_eligible(tt.id,
            wf_kind(CASE WHEN tt.path_frozen_at IS NULL THEN wf_levels_live(tt.id) ELSE tt.levels_required END, greatest(tt.current_level, 1)), ${userId}::uuid)))`);
  }
  return out;
}

/** `SELECT vis.id ...` of the sites that pass the stage and bucket filters over every active site, to use as `s.id IN (...)` in another list; null when no filter is set. */
export function siteStageIds(userId: string, f: SiteStageFilter): Prisma.Sql | null {
  const conds = siteStageConds(userId, f);
  if (!conds.length) return null;
  return Prisma.sql`WITH vis AS (SELECT * FROM sites WHERE is_active), ${siteStageCtes(f.stream, f.view)}
    SELECT vis.id FROM vis LEFT JOIN ss ON ss.site_id = vis.id WHERE ${Prisma.join(conds, ' AND ')}`;
}

/** The workflow locks (`locked`, `open`) and data gaps (`with`, `without`) filters on a sites row aliased `s`; shared by GET /sites and GET /site-master/{menu}/rows (0.15.50). */
export function siteLocksGapsConds(locks?: string, gaps?: string): Prisma.Sql[] {
  const out: Prisma.Sql[] = [];
  if (locks) out.push(Prisma.sql`s.workflow_locks = ${locks === 'locked'}`);
  if (gaps) out.push(gaps === 'with' ? Prisma.sql`site_data_gap_count(s.id) > 0` : Prisma.sql`site_data_gap_count(s.id) = 0`);
  return out;
}

@Injectable()
export class SitesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly view: TaskViewService,
    private readonly registers: RegistersService,
    private readonly filters: FilterCatalogService,
  ) {}

  private intList(q: Record<string, unknown>, key: string, min: number, max: number): number[] {
    const v = q[key];
    if (v === undefined) return [];
    const arr = Array.isArray(v) ? v : [v];
    return arr.map((x) => {
      const n = typeof x === 'string' && /^[0-9]+$/.test(x) ? Number(x) : Number.NaN;
      if (!Number.isInteger(n) || n < min || n > max) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is an integer from ${min} to ${max}.` }]);
      return n;
    });
  }

  private async streamsOf(workflowIds: string[]): Promise<Map<string, StreamDto[]>> {
    const out = new Map<string, StreamDto[]>();
    if (workflowIds.length === 0) return out;
    const rows = await this.db.tx.$queryRaw<StreamRow[]>(Prisma.sql`
      SELECT workflow_id::text AS workflow_id, code, name_en, name_ar, sort_order FROM workflow_streams WHERE workflow_id = ANY(${workflowIds}::uuid[]) ORDER BY sort_order`);
    for (const r of rows) {
      const list = out.get(r.workflow_id) ?? [];
      list.push({ code: r.code, name_en: r.name_en, name_ar: r.name_ar, sort_order: r.sort_order });
      out.set(r.workflow_id, list);
    }
    return out;
  }

  /** The views of the workflow versions with the stages and tasks in force now (members that wait for the O&M assignment are left out until it is made). */
  private async viewsOf(workflowIds: string[]): Promise<Map<string, ViewDto[]>> {
    const out = new Map<string, ViewDto[]>();
    if (workflowIds.length === 0) return out;
    const rows = await this.db.tx.$queryRaw<(ViewDto & { workflow_id: string })[]>(Prisma.sql`
      SELECT v.workflow_id::text AS workflow_id, v.code, v.name_en, v.name_ar, v.sort_order,
        coalesce(array_agg(m.member_code ORDER BY length(m.member_code), m.member_code) FILTER (WHERE m.member_kind = 'stage'), '{}') AS stage_codes,
        coalesce(array_agg(m.member_code ORDER BY length(m.member_code), m.member_code) FILTER (WHERE m.member_kind = 'task'), '{}') AS task_codes
      FROM workflow_views v
      LEFT JOIN workflow_view_members m ON m.workflow_id = v.workflow_id AND m.view_code = v.code AND (m.om_assigned IS NULL OR m.om_assigned = ${OM_ASSIGNED})
      WHERE v.workflow_id = ANY(${workflowIds}::uuid[]) GROUP BY v.workflow_id, v.code, v.name_en, v.name_ar, v.sort_order ORDER BY v.sort_order`);
    for (const { workflow_id, ...v } of rows) out.set(workflow_id, [...(out.get(workflow_id) ?? []), v]);
    return out;
  }

  // ------------------------------------------------------------------ GET /sites
  async list(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.requireRegions('sites', 'view');
    const { limit, offset } = offsetPage(q);

    const stageCode = oneParam(q, 'stage_code');
    const bucket = oneParam(q, 'bucket') ?? 'all';
    const stream = oneParam(q, 'stream');
    const view = oneParam(q, 'view');
    const sort = oneParam(q, 'sort') ?? 'site_code';
    if (!(BUCKETS as readonly string[]).includes(bucket)) throw problems.validation([{ path: '/bucket', code: 'invalid', message: 'Unknown bucket.' }]);
    if (!(SORTS as readonly string[]).includes(sort)) throw problems.validation([{ path: '/sort', code: 'invalid', message: 'Unknown sort.' }]);
    if (stream !== undefined) await this.requireGroup('stream', stream);
    if (view !== undefined) await this.requireGroup('view', view);
    const where = await this.baseWhere(auth, q, regions);
    // 0.15.33 (audit E section 2, migration 0119): the sites a dashboard card counts, from the dashboard's own engine, so the card and its list agree
    const drill = await this.drillIds(q, stream, view);
    if (drill) where.push(Prisma.sql`s.id = ANY(${drill}::uuid[])`);

    const post: Prisma.Sql[] = [];
    post.push(...siteStageConds(auth.user.id, { stageCode, bucket, stream, view }));
    // with a dashboard filter the stream and the view keep the sites by the dashboard's rule (dash_drill_sites), not by the list's own
    if ((stream || view) && !drill) post.push(Prisma.sql`coalesce(ss.has_work, false)`);

    const dir = sort.startsWith('-') ? Prisma.sql`DESC` : Prisma.sql`ASC`;
    const key = sort.replace(/^-/, '');
    const order =
      key === 'region' ? Prisma.sql`vis.region_id ${dir}, vis.site_code ASC`
      : key === 'stage' ? Prisma.sql`ss.cur_seq ${dir} NULLS LAST, vis.site_code ASC`
      : key === 'due_date' ? Prisma.sql`ss.next_due ${dir} NULLS LAST, vis.site_code ASC`
      : Prisma.sql`vis.site_code ${dir}`;

    const rows = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`
      WITH vis AS (
        SELECT s.*, c.cluster_code AS cluster_code_v, wd.version AS wf_version
        FROM sites s JOIN workflow_definitions wd ON wd.id = s.workflow_version_id LEFT JOIN clusters c ON c.id = s.cluster_id
        WHERE ${Prisma.join(where, ' AND ')}
      ), ${siteStageCtes(stream, view)}
      SELECT vis.id::text AS id, vis.site_code, vis.name, vis.name_ar, vis.region_id, vis.cluster_code_v AS cluster_code, vis.delivery_scenario::text AS delivery_scenario,
        vis.overall_status::text AS overall_status, vis.current_milestone AS current_milestone_col, vis.next_milestone AS next_milestone_col,
        vis.wf_version AS workflow_version, vis.workflow_version_id::text AS workflow_id, vis.workflow_locks, count(*) OVER () AS total
      FROM vis LEFT JOIN ss ON ss.site_id = vis.id
      ${post.length > 0 ? Prisma.sql`WHERE ${Prisma.join(post, ' AND ')}` : Prisma.empty}
      ORDER BY ${order}, vis.id
      LIMIT ${limit + 1} OFFSET ${offset}`);

    const page = rows.slice(0, limit);
    if (page.length > 0) {
      // 0085: the data gaps of the page only (one call per shown site)
      const g = await this.db.tx.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`SELECT x.id::text AS id, site_data_gap_count(x.id) AS n FROM unnest(${page.map((p) => p.id)}::uuid[]) AS x(id)`);
      const m = new Map(g.map((r) => [r.id, Number(r.n)]));
      for (const p of page) p.data_gaps = m.get(p.id) ?? 0;
    }
    const items = await this.listItems(page, stream, view);
    // W8 item 6 (0.15.68): `counts.total` = every site the caller may see on this screen (active, the caller's regions; a stream or a view keeps
    // the sites with work in it), `counts.filtered` = the sites that match the filters and the search. Both read in the caller's transaction (RLS).
    const filtered = rows[0] ? Number(rows[0].total) : offset > 0 ? await this.countFiltered(where, post, stream, view) : 0;
    const scope: Prisma.Sql[] = [Prisma.sql`s.is_active`];
    if (regions !== null) scope.push(Prisma.sql`s.region_id = ANY(${regions}::int[])`);
    const total = await this.countFiltered(scope, (stream || view) ? [Prisma.sql`coalesce(ss.has_work, false)`] : [], stream, view);
    // found / not found: the caller's Sites view regions, as the rows themselves
    const search = await pastedSearchResult(this.db.tx, parseSiteSearch(oneParam(q, 'q')), siteScope(regions));
    return {
      items,
      page: {
        limit,
        next_cursor: rows.length > limit ? encodeCursor([String(offset + limit)]) : null,
        total: filtered,
      },
      counts: { total, filtered },
      ...(search ? { search } : {}),
    };
  }

  /** The number of sites for a site condition and the stage conditions of GET /sites (the same CTEs as the list, so the counts and the rows agree). */
  private async countFiltered(where: Prisma.Sql[], post: Prisma.Sql[], stream: string | undefined, view: string | undefined): Promise<number> {
    if (post.length === 0) {
      const r0 = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
        SELECT count(*) AS n FROM sites s JOIN workflow_definitions wd ON wd.id = s.workflow_version_id LEFT JOIN clusters c ON c.id = s.cluster_id
        WHERE ${Prisma.join(where, ' AND ')}`);
      return Number(r0[0]?.n ?? 0);
    }
    const r = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      WITH vis AS (
        SELECT s.* FROM sites s JOIN workflow_definitions wd ON wd.id = s.workflow_version_id LEFT JOIN clusters c ON c.id = s.cluster_id
        WHERE ${Prisma.join(where, ' AND ')}
      ), ${siteStageCtes(stream, view)}
      SELECT count(*) AS n FROM vis LEFT JOIN ss ON ss.site_id = vis.id
      ${post.length > 0 ? Prisma.sql`WHERE ${Prisma.join(post, ' AND ')}` : Prisma.empty}`);
    return Number(r[0]?.n ?? 0);
  }

  /**
   * 0.15.33 (audit E section 2, migration 0119): `dashboard_status` (the derived overall status of the dashboard's status chips) or `milestone_reached`
   * (the sites whose milestone is done: the RFI, On-Air, HOTO and Final Closure cards), as of `ref_date` (default today; a past date reads its snapshot
   * when there is one), with the dashboard filters region_id (one region), cluster_code, scenario, stream and view. The set is computed by
   * dash_drill_sites with the engine of GET /dashboard (the caller's dashboard.view regions), so the list count equals the card count. Null = no
   * dashboard filter.
   */
  private async drillIds(q: Record<string, unknown>, stream: string | undefined, view: string | undefined): Promise<string[] | null> {
    const status = oneParam(q, 'dashboard_status');
    const milestone = oneParam(q, 'milestone_reached');
    const ref = oneParam(q, 'ref_date');
    if (ref !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(ref) || Number.isNaN(Date.parse(`${ref}T00:00:00Z`)) || new Date(`${ref}T00:00:00Z`).toISOString().slice(0, 10) !== ref)) {
      throw problems.validation([{ path: '/ref_date', code: 'invalid', message: 'ref_date is a date, YYYY-MM-DD.' }]);
    }
    if (status === undefined && milestone === undefined) {
      if (ref !== undefined) throw problems.validation([{ path: '/ref_date', code: 'invalid', message: 'ref_date goes with dashboard_status or milestone_reached.' }]);
      return null;
    }
    if (status !== undefined && milestone !== undefined) {
      throw problems.validation([{ path: '/milestone_reached', code: 'invalid', message: 'Use dashboard_status or milestone_reached, not both.' }]);
    }
    if (status !== undefined && !STATUSES.includes(status)) throw problems.validation([{ path: '/dashboard_status', code: 'invalid', message: 'Unknown overall status.' }]);
    if (milestone !== undefined && !/^[A-Za-z0-9_-]{1,40}$/.test(milestone)) {
      throw problems.validation([{ path: '/milestone_reached', code: 'invalid', message: 'milestone_reached is a milestone (stage) code such as MS6.' }]);
    }
    const regionIds = this.intList(q, 'region_id', 1, 99);
    const region = regionIds.length === 1 ? regionIds[0]! : null;
    const r = await this.db.tx.$queryRaw<{ ids: string[] | null }[]>(Prisma.sql`
      SELECT dash_drill_sites(${ref ?? null}::date, ${region}::int, ${oneParam(q, 'cluster_code') ?? null}::text, ${oneParam(q, 'scenario') ?? null}::text,
        ${stream ?? null}::text, ${view ?? null}::text, ${status ?? null}::text, ${milestone ?? null}::text)::text[] AS ids`);
    return r[0]?.ids ?? [];
  }

  /**
   * The site-level conditions of GET /sites (alias s = sites, c = clusters, wd = workflow_definitions): the caller's regions (B3), the simple
   * filters, the pasted Site IDs, the F3 filter tree and the custom field pairs. Shared with the sites board (F5, 0.15.32), so both read the
   * same sites for the same query.
   */
  async baseWhere(auth: AuthContext, q: Record<string, unknown>, regions: number[] | null): Promise<Prisma.Sql[]> {
    // W8 item 5 (0.15.68): one token = contains on code, owner ID and name; a pasted list = exact Site ID or Site Owner ID, ignoring case
    const search = parseSiteSearch(oneParam(q, 'q'));
    const scenario = oneParam(q, 'scenario');
    const status = oneParam(q, 'overall_status');
    const cluster = oneParam(q, 'cluster_code');
    const batch = oneParam(q, 'delivery_batch');
    const wfv = oneParam(q, 'workflow_version');
    const coords = oneParam(q, 'coordinates');
    const locks = oneParam(q, 'workflow_locks');
    const gaps = oneParam(q, 'data_gaps');
    const regionIds = this.intList(q, 'region_id', 1, 99);
    if (scenario !== undefined && !SCENARIOS.includes(scenario)) throw problems.validation([{ path: '/scenario', code: 'invalid', message: 'Unknown delivery scenario.' }]);
    if (status !== undefined && !STATUSES.includes(status)) throw problems.validation([{ path: '/overall_status', code: 'invalid', message: 'Unknown overall status.' }]);
    if (coords !== undefined && coords !== 'missing' && coords !== 'valid') throw problems.validation([{ path: '/coordinates', code: 'invalid', message: 'coordinates is missing or valid.' }]);
    if (wfv !== undefined && !/^[0-9]{1,6}$/.test(wfv)) throw problems.validation([{ path: '/workflow_version', code: 'invalid', message: 'workflow_version is a positive integer.' }]);
    if (locks !== undefined && locks !== 'locked' && locks !== 'open') throw problems.validation([{ path: '/workflow_locks', code: 'invalid', message: 'workflow_locks is locked or open.' }]);
    if (gaps !== undefined && gaps !== 'with' && gaps !== 'without') throw problems.validation([{ path: '/data_gaps', code: 'invalid', message: 'data_gaps is with or without.' }]);

    const where: Prisma.Sql[] = [Prisma.sql`s.is_active`];
    if (regions !== null) where.push(Prisma.sql`s.region_id = ANY(${regions}::int[])`);
    if (regionIds.length > 0) where.push(Prisma.sql`s.region_id = ANY(${regionIds}::int[])`);
    // 0.15.17 (F4): a pasted list of Site IDs (commas, spaces or new lines), at most 500; the match ignores case
    const siteCodes = (oneParam(q, 'site_codes') ?? '').split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (siteCodes.length > 500) throw problems.validation([{ path: '/site_codes', code: 'invalid', message: 'At most 500 Site IDs.' }]);
    if (siteCodes.length > 0) where.push(Prisma.sql`upper(s.site_code) = ANY(${siteCodes}::text[])`);
    const byText = siteSearchCond(search);
    if (byText) where.push(byText);
    if (scenario) where.push(Prisma.sql`s.delivery_scenario::text = ${scenario}`);
    if (status) where.push(Prisma.sql`s.overall_status::text = ${status}`);
    if (cluster) where.push(Prisma.sql`c.cluster_code = ${cluster}`);
    if (batch) where.push(Prisma.sql`s.delivery_batch = ${batch}`);
    if (wfv) where.push(Prisma.sql`wd.version = ${Number(wfv)}`);
    where.push(...siteLocksGapsConds(locks, gaps));
    // 0.14.5: the sites the dashboard map cannot draw (no valid coordinates, OV-12; not cancelled, the map's count), and the others
    if (coords === 'missing') where.push(Prisma.sql`NOT coalesce(${HAS_COORDINATES}, false) AND s.overall_status <> 'cancelled'`);
    else if (coords === 'valid') where.push(Prisma.sql`coalesce(${HAS_COORDINATES}, false)`);
    // F3 (0.15.31): the AND/OR filter of a saved view, compiled on the server against the sites whitelist (alias s); the region scope above stays
    const adv = await this.filters.fromQuery('sites', q);
    if (adv) where.push(adv);
    for (const pair of this.customPairs(q)) {
      where.push(Prisma.sql`EXISTS (SELECT 1 FROM field_definitions fd WHERE fd.entity_type = 'site' AND fd.code = ${pair[0]} AND fd.is_active AND fd.in_list_filters
        AND coalesce(app_resolve_field_access(${auth.user.id}::uuid, fd.id)::text, 'edit') <> 'hidden') AND s.custom ->> ${pair[0]} = ${pair[1]}`);
    }
    return where;
  }

  private customPairs(q: Record<string, unknown>): [string, string][] {
    const v = q.custom;
    if (v === undefined) return [];
    const arr = Array.isArray(v) ? v : [v];
    return arr.map((x) => {
      const m = typeof x === 'string' ? /^([a-z0-9_]+):(.+)$/.exec(x) : null;
      if (!m) throw problems.validation([{ path: '/custom', code: 'invalid', message: 'custom is code:value.' }]);
      return [m[1] as string, m[2] as string];
    });
  }

  /** 422 for a stream or view code that is malformed or that no workflow version (or the given one) has. */
  private async requireGroup(kind: 'stream' | 'view', code: string, workflowId?: string): Promise<void> {
    if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(code)) throw problems.validation([{ path: `/${kind}`, code: 'invalid', message: `${kind} is a ${kind} code such as CW.` }]);
    const table = Prisma.raw(kind === 'stream' ? 'workflow_streams' : 'workflow_views');
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM ${table} WHERE code = ${code} ${workflowId ? Prisma.sql`AND workflow_id = ${workflowId}::uuid` : Prisma.empty}`);
    if (Number(rows[0]?.n ?? 0) === 0) throw problems.validation([{ path: `/${kind}`, code: `unknown_${kind}`, message: `There is no ${kind} ${code}.` }]);
  }

  /** Per-site items for a page (or one site): the stage rows of the site's whole workflow are read once, then rail and streams are built from them. */
  private async listItems(page: SiteRow[], stream: string | undefined, view: string | undefined): Promise<Record<string, unknown>[]> {
    if (page.length === 0) return [];
    const ids = page.map((p) => p.id);
    const stageRows = (v?: string): Promise<StageRow[]> => this.db.tx.$queryRaw<StageRow[]>(Prisma.sql`
      SELECT s.id::text AS site_id, st.code, st.seq, st.stream_code, st.name_en, st.name_ar,
        a.total, a.done, a.late, a.waiting, a.started, a.has_ms, a.ms_done, a.ms_na, a.ms_date
      FROM sites s
      JOIN stage_definitions st ON st.workflow_id = s.workflow_version_id AND st.is_active ${stageInView(v)}
      ${stageAgg(v)}
      WHERE s.id = ANY(${ids}::uuid[]) ORDER BY s.id, st.seq`);
    const stages = await stageRows();
    const inScope = view ? await stageRows(view) : stages; // a view counts only its own tasks, so its stage rows are read again
    const workflowIds = [...new Set(page.map((p) => p.workflow_id))];
    const streams = await this.streamsOf(workflowIds);
    const views = await this.viewsOf(workflowIds);
    return page.map((site) => {
      const all = stages.filter((r) => r.site_id === site.id);
      const mine = inScope.filter((r) => r.site_id === site.id);
      const scope = stream ? mine.filter((r) => r.stream_code === stream) : mine;
      return this.siteItem(site, all, scope, streams.get(site.workflow_id) ?? [], (views.get(site.workflow_id) ?? []).map((v) => ({ code: v.code, name_en: v.name_en, name_ar: v.name_ar, sort_order: v.sort_order })));
    });
  }

  private siteItem(site: SiteRow, all: StageRow[], scope: StageRow[], streams: StreamDto[], views: ViewRefDto[]): Record<string, unknown> {
    const open = scope.filter((r) => !stageDone(r) && !stageNa(r));
    const current = open[0];
    const doneRows = scope.filter(stageDone);
    const lastDone = doneRows[doneRows.length - 1];
    const rail = scope.map((r) => ({
      code: r.code,
      state: stageDone(r) ? 'done' : stageNa(r) ? 'na' : r === current ? (Number(r.late) > 0 ? 'late' : 'current') : 'planned',
    }));
    return {
      id: site.id,
      site_code: site.site_code,
      name: site.name,
      name_ar: site.name_ar,
      region_id: site.region_id,
      cluster_code: site.cluster_code,
      ...(site.delivery_scenario ? { delivery_scenario: site.delivery_scenario } : {}),
      overall_status: site.overall_status,
      current_milestone: lastDone ? lastDone.code : (scope.length === all.length ? site.current_milestone_col : null),
      next_milestone: current ? current.code : null,
      workflow_version: site.workflow_version,
      workflow_locks: site.workflow_locks !== false,
      data_gaps: Number(site.data_gaps ?? 0),
      late_task_count: scope.reduce((n, r) => n + Number(r.late), 0),
      waiting_approval_count: scope.reduce((n, r) => n + Number(r.waiting), 0),
      rail,
      streams: streams.map((s) => this.streamStatus(s, all.filter((r) => r.stream_code === s.code))),
      views,
    };
  }

  private streamStatus(s: StreamDto, rows: StageRow[]): StreamStatusDto {
    const live = rows.filter((r) => !stageNa(r));
    const open = live.filter((r) => !stageDone(r));
    const last = rows[rows.length - 1];
    const started = rows.some((r) => Number(r.started) > 0);
    const state: StreamStatusDto['state'] = live.length === 0 ? 'na' : open.length === 0 ? 'done' : started ? 'in_progress' : 'not_started';
    return {
      ...s,
      state,
      current_stage: open[0]?.code ?? null,
      done_tasks: rows.reduce((n, r) => n + Number(r.done), 0),
      total_tasks: rows.reduce((n, r) => n + Number(r.total), 0),
      late_count: rows.reduce((n, r) => n + Number(r.late), 0),
      milestone_date: last && last.ms_done ? last.ms_date : null,
    };
  }

  // ------------------------------------------------------------------ GET /sites/{id}
  private async siteRow(regions: number[] | null, id: string): Promise<(SiteRow & Record<string, unknown>) | undefined> {
    if (!uuidSchema.safeParse(id).success) return undefined;
    const rows = await this.db.tx.$queryRaw<(SiteRow & Record<string, unknown>)[]>(Prisma.sql`
      SELECT s.id::text AS id, s.site_code, s.name, s.name_ar, s.region_id, c.cluster_code, s.cluster_id::text AS cluster_id, s.delivery_scenario::text AS delivery_scenario,
        s.overall_status::text AS overall_status, s.current_milestone AS current_milestone_col, s.next_milestone AS next_milestone_col,
        wd.version AS workflow_version, s.workflow_version_id::text AS workflow_id, s.owner_site_id, s.sub_region, s.latitude::float8 AS latitude,
        s.longitude::float8 AS longitude, s.address, s.site_type, s.project_phase, s.tower_owner, s.tower_type, s.tower_height_m::float8 AS tower_height_m, s.delivery_batch, s.cw_delivery_model,
        s.scope_tower_erection::text AS scope_tower_erection, s.scope_site_adaption::text AS scope_site_adaption, s.scope_gecol_power::text AS scope_gecol_power,
        s.scope_hlc_fiber::text AS scope_hlc_fiber, s.scope_te_full::text AS scope_te_full, s.scope_te_ip_router_only::text AS scope_te_ip_router_only,
        s.updated_at, s.custom, s.workflow_locks, site_data_gap_count(s.id) AS data_gaps, s.workflow_locks_changed_at, s.workflow_locks_reason,
        s.workflow_locks_changed_by::text AS workflow_locks_changed_by, swl_can_manage(s.id) AS workflow_locks_can_manage, site_data_gaps(s.id) AS data_gap_detail, 1::bigint AS total
      FROM sites s JOIN workflow_definitions wd ON wd.id = s.workflow_version_id LEFT JOIN clusters c ON c.id = s.cluster_id
      WHERE s.id = ${id}::uuid ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}`);
    return rows[0];
  }

  async get(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('sites', 'view');
    const site = await this.siteRow(regions, id);
    if (!site) throw problems.notFound('The site does not exist or is not visible to you.');
    // N-092 (0899): a served site record is a 'site' who-viewed row when that type is on.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT log_record_view('site'::text, ${String(site.id)}::text, ${String(site.id)}::uuid, ${site.region_id ?? null}::int)`);
    const [item] = await this.listItems([site], undefined, undefined);
    if (!item) throw problems.notFound();

    const nodes = await this.pipeline(site);
    const counts = await this.db.tx.$queryRaw<{ open_snags: bigint; open_issues: bigint; documents_missing: bigint }[]>(Prisma.sql`
      SELECT (SELECT count(*) FROM snags WHERE site_id = ${site.id}::uuid AND status IN ('open', 'fix_uploaded', 'in_review')) AS open_snags,
        (SELECT count(*) FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id, r.site_id, r.data FROM register_records r WHERE r.register_key = 'issues' AND r.state = 'approved' ORDER BY r.entity_id, r.version_no DESC) i
          WHERE i.site_id = ${site.id}::uuid AND (CASE WHEN i.data ->> 'raised_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (i.data ->> 'raised_date')::date END) IS NOT NULL AND (CASE WHEN lower(coalesce(i.data ->> 'issue_status', '')) ~ '^(closed|resolved|done|cancel)' THEN 'closed' WHEN lower(coalesce(i.data ->> 'issue_status', '')) ~ '^(in.?progress|ongoing|mitigat)' THEN 'in_progress' WHEN lower(coalesce(i.data ->> 'issue_status', '')) IN ('n/a', 'na') THEN 'na' ELSE 'open' END)::text IN ('open', 'in_progress')) AS open_issues,
        (SELECT count(*) FROM document_slots ds JOIN document_types dt ON dt.id = ds.doc_type_id
           WHERE ds.site_id = ${site.id}::uuid AND ds.status = 'missing' AND dt.is_mandatory) AS documents_missing`);
    const cluster = site.cluster_id ? await this.clusterProgress(String(site.cluster_id), String(site.cluster_code)) : null;
    const flag = (v: unknown): string | null => (v === 'yes' || v === 'na' ? v : null);
    const custom = await this.visibleCustom(auth, site.custom);
    const detail: Record<string, unknown> = {
      ...item,
      owner_site_id: site.owner_site_id,
      sub_region: site.sub_region,
      latitude: site.latitude,
      longitude: site.longitude,
      address: site.address,
      site_type: site.site_type,
      project_phase: site.project_phase,
      delivery_batch: site.delivery_batch,
      cw_delivery_model: site.cw_delivery_model,
      tower_owner: site.tower_owner ?? null,
      tower_type: site.tower_type ?? null,
      tower_height_m: site.tower_height_m ?? null,
      scope_flags: {
        tower_erection: flag(site.scope_tower_erection),
        site_adaption: flag(site.scope_site_adaption),
        gecol_power: flag(site.scope_gecol_power),
        hlc_fiber: flag(site.scope_hlc_fiber),
        te_full: flag(site.scope_te_full),
        te_ip_router_only: flag(site.scope_te_ip_router_only),
      },
      cluster_progress: cluster,
      // 0085: who switched the locks last, why, and whether the caller may switch them; the data gaps one by one
      workflow_locks_info: {
        changed_at: site.workflow_locks_changed_at ?? null,
        changed_by: site.workflow_locks_changed_by ? (await this.view.userRefs([String(site.workflow_locks_changed_by)])).get(String(site.workflow_locks_changed_by)) ?? null : null,
        reason: site.workflow_locks_reason ?? null,
        can_manage: site.workflow_locks_can_manage === true,
      },
      data_gap_items: ((site.data_gap_detail as { items?: unknown[] } | null)?.items ?? []),
      pipeline: nodes,
      // Q349: the site page follows the same setting as the dashboard (dashboard.pipeline_variant: A = rings, B = flat track)
      pipeline_variant: (await this.db.tx.$queryRaw<{ v: string }[]>`SELECT dash_pipeline_variant() AS v`)[0]?.v === 'B' ? 'B' : 'A',
      counts: {
        open_snags: Number(counts[0]?.open_snags ?? 0),
        open_issues: Number(counts[0]?.open_issues ?? 0),
        documents_missing: Number(counts[0]?.documents_missing ?? 0),
      },
      version: siteVersion(site.updated_at),
    };
    if (Object.keys(custom).length > 0) detail.custom = custom;
    const edits = await this.adminEdits(auth, id);
    detail.admin_edits = edits;
    detail.admin_override_active = edits.active_count > 0;
    detail.can_admin_edit = (await this.db.tx.$queryRaw<{ a: boolean }[]>(Prisma.sql`SELECT coalesce(app_user_is_system_admin(${auth.user.id}::uuid), false) AS a`))[0]?.a === true;
    detail.custom_fields = await this.customFields(auth, site.region_id);
    return detail;
  }

  /** The site's custom fields the caller may see (Q130: near_airport), with whether the caller may edit each one (sites edit in the region and the field rule). */
  private async customFields(auth: AuthContext, region: number): Promise<Record<string, unknown>[]> {
    const rows = await this.db.tx.$queryRaw<{ code: string; label_en: string; label_ar: string | null; data_type: string; section: string | null; required: boolean; requires_approval: boolean; access: string | null }[]>(Prisma.sql`
      SELECT fd.code, fd.label_en, fd.label_ar, fd.data_type::text AS data_type, fd.section, fd.required, fd.requires_approval, app_resolve_field_access(${auth.user.id}::uuid, fd.id)::text AS access
      FROM field_definitions fd WHERE fd.entity_type = 'site' AND fd.is_active AND fd.task_code IS NULL ORDER BY fd.sort_order, fd.code COLLATE "C"`);
    const regions = (await this.access.hasGrant(auth, 'sites', 'edit')) ? await this.access.regions('sites', 'edit') : [];
    const mayEdit = regions === null || regions.includes(region);
    return rows
      .filter((r) => r.access !== 'hidden')
      .map((r) => ({ code: r.code, label_en: r.label_en, label_ar: r.label_ar, type: r.data_type, section: r.section, required: r.required, can_edit: mayEdit && (r.access ?? 'edit') === 'edit',
        requires_approval: r.requires_approval }));
  }

  // ------------------------------------------------------------------ PATCH /sites/{id} (Q130: custom fields of the site, through site_save_custom)
  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('sites', 'view');
    const body = parse(patchSchema, raw);
    const site = await this.siteRow(regions, id);
    if (!site) throw problems.notFound('The site does not exist or is not visible to you.');
    const seen = await this.db.tx.$queryRaw<{ t: string }[]>(Prisma.sql`SELECT updated_at::text AS t FROM sites WHERE id = ${id}::uuid`);
    checkIfMatch(ifMatch, siteVersion(site.updated_at));
    await this.db.tx.$executeRaw`SAVEPOINT site_save`;
    try {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT site_save_custom(${id}::uuid, ${seen[0]?.t ?? null}::timestamptz, ${JSON.stringify(body.custom)}::jsonb, ${body.reason ?? null}::text)`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT site_save`;
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT site_save`;
      throw p;
    }
    return this.get(auth, id);
  }

  // ------------------------------------------------------------------ POST /sites/{id}/admin-edits (0088, site_admin_edit)
  /** A System Admin edits identity, scenario, scope flags and custom fields at once: a reason, a step-up, the audit before and after, reversible (POST /overrides/{id}/revert). */
  async adminEdit(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('sites', 'view');
    const body = parse(adminEditSchema, raw);
    const site = await this.siteRow(regions, id);
    if (!site) throw problems.notFound('The site does not exist or is not visible to you.');
    const seen = await this.db.tx.$queryRaw<{ t: string }[]>(Prisma.sql`SELECT updated_at::text AS t FROM sites WHERE id = ${id}::uuid`);
    checkIfMatch(ifMatch, siteVersion(site.updated_at));
    const { reason, ...patch } = body;
    await this.db.tx.$executeRaw`SAVEPOINT site_admin_edit`;
    try {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT site_admin_edit(${id}::uuid, ${seen[0]?.t ?? null}::timestamptz, ${JSON.stringify(patch)}::jsonb, ${reason}::text)`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT site_admin_edit`;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT site_admin_edit`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
    return this.get(auth, id);
  }

  /** GET /sites/{id}/admin-edits: the direct admin edits of the site (20 newest) and how many are in force. */
  async adminEdits(auth: AuthContext, id: string): Promise<{ active_count: number; items: unknown[] }> {
    const regions = await this.access.requireRegions('sites', 'view');
    if (!(await this.siteRow(regions, id))) throw problems.notFound('The site does not exist or is not visible to you.');
    const rows = await this.db.tx.$queryRaw<{ r: { active_count: number; items: OverrideJson[] } | null }[]>(Prisma.sql`SELECT site_admin_edits_json(${id}::uuid) AS r`);
    const r = rows[0]?.r ?? { active_count: 0, items: [] };
    return { active_count: Number(r.active_count), items: await overrideDtos(this.view, r.items) };
  }

  // ------------------------------------------------------------------ POST /sites/{id}/change-proposals (Q225, site_propose_change)
  /**
   * A rule-affecting site field (near_airport) and, since Q473, the identity of the site (names, coordinates, region, cluster) are changed by a Change Control draft per
   * field, entered by the caller as L1; it applies after L2 approval. Region and cluster are for a System Admin (403 for anybody else).
   */
  async propose(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('sites', 'view');
    const body = parse(proposalSchema, raw);
    const site = await this.siteRow(regions, id);
    if (!site) throw problems.notFound('The site does not exist or is not visible to you.');
    await this.db.tx.$executeRaw`SAVEPOINT site_propose`;
    try {
      const items: Record<string, unknown>[] = [];
      if (body.identity) {
        const rows = await this.db.tx.$queryRaw<{ r: { items: Record<string, unknown>[] } }[]>(Prisma.sql`
          SELECT site_propose_identity(${id}::uuid, ${JSON.stringify(body.identity)}::jsonb, ${body.reason}::text) AS r`);
        items.push(...(rows[0]?.r.items ?? []));
      }
      if (body.custom) {
        const rows = await this.db.tx.$queryRaw<{ r: { items: Record<string, unknown>[] } }[]>(Prisma.sql`
          SELECT site_propose_change(${id}::uuid, ${JSON.stringify(body.custom)}::jsonb, ${body.reason}::text) AS r`);
        items.push(...(rows[0]?.r.items ?? []));
      }
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT site_propose`;
      return { items };
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT site_propose`;
      throw p;
    }
  }

  /** Custom field values of the site that the caller may see (field-level rules: a hidden field is left out). */
  private async visibleCustom(auth: AuthContext, custom: unknown): Promise<Record<string, unknown>> {
    if (!custom || typeof custom !== 'object') return {};
    const values = custom as Record<string, unknown>;
    const codes = Object.keys(values);
    if (codes.length === 0) return {};
    const rows = await this.db.tx.$queryRaw<{ code: string; access: string | null }[]>(Prisma.sql`
      SELECT fd.code, app_resolve_field_access(${auth.user.id}::uuid, fd.id)::text AS access
      FROM field_definitions fd WHERE fd.entity_type = 'site' AND fd.is_active AND fd.code = ANY(${codes}::text[])`);
    const out: Record<string, unknown> = {};
    for (const r of rows) if (r.access !== 'hidden') out[r.code] = values[r.code];
    return out;
  }

  private async clusterProgress(clusterId: string, code: string): Promise<Record<string, unknown>> {
    const r = await this.db.tx.$queryRaw<{ total: bigint; at_pac: bigint; kpi: string | null }[]>(Prisma.sql`
      SELECT (SELECT count(*) FROM sites x WHERE x.cluster_id = ${clusterId}::uuid AND x.is_active) AS total,
        (SELECT count(DISTINCT x.id) FROM sites x
           JOIN stage_definitions st ON st.workflow_id = x.workflow_version_id AND st.code = ${TE_PAC_STAGE_CODE}
           JOIN task_definitions td ON td.stage_id = st.id AND td.is_milestone_task
           JOIN task_instances t ON t.site_id = x.id AND t.task_def_id = td.id AND t.state = 'approved'
         WHERE x.cluster_id = ${clusterId}::uuid AND x.is_active) AS at_pac,
        (SELECT kpi_acceptance_date::text FROM clusters WHERE id = ${clusterId}::uuid) AS kpi`);
    return { cluster_code: code, sites_total: Number(r[0]?.total ?? 0), sites_at_te_pac: Number(r[0]?.at_pac ?? 0), kpi_acceptance_date: r[0]?.kpi ?? null };
  }

  /** Milestones and the gates between them, in workflow order (gate Gn sits before milestone n). A gate's date is the previous milestone's date. */
  private async pipeline(site: SiteRow): Promise<Record<string, unknown>[]> {
    const stages = await this.db.tx.$queryRaw<StageRow[]>(Prisma.sql`
      SELECT s.id::text AS site_id, st.code, st.seq, st.stream_code, st.name_en, st.name_ar,
        a.total, a.done, a.late, a.waiting, a.started, a.has_ms, a.ms_done, a.ms_na, a.ms_date
      FROM sites s JOIN stage_definitions st ON st.workflow_id = s.workflow_version_id AND st.is_active
      ${stageAgg()}
      WHERE s.id = ${site.id}::uuid ORDER BY st.seq`);
    // gate_eval (migration 0017): the gate date (previous milestone date, later when a required permit starts later, shifted by Change Control) and why it is closed
    const gates = await this.db.tx.$queryRaw<{ link_code: string; seq: number; name_en: string; name_ar: string | null; from_code: string; to_code: string;
      gate_status: string; gate_date: string | null; shifted: boolean; reasons: unknown }[]>(Prisma.sql`
      SELECT r.link_code, r.seq, r.name_en, r.name_ar, r.from_code, r.to_code, ge.status AS gate_status, ge.gate_date::text AS gate_date, ge.shifted, ge.reasons
      FROM phase_gate_rules r CROSS JOIN LATERAL gate_eval(${site.id}::uuid, r.link_code) ge
      WHERE r.workflow_id = ${site.workflow_id}::uuid AND r.is_active ORDER BY r.seq`);
    const baselines = await this.db.tx.$queryRaw<{ milestone_code: string; baseline_date: string | null }[]>(Prisma.sql`
      SELECT DISTINCT ON (be.milestone_code) be.milestone_code, be.baseline_date::text AS baseline_date
      FROM baseline_entries be JOIN baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
      WHERE be.site_id = ${site.id}::uuid ORDER BY be.milestone_code, bv.version DESC`);
    // variance in working days: actual minus baseline (negative = early)
    const pairs = stages.flatMap((r) => {
      const b = baselines.find((x) => x.milestone_code === r.code)?.baseline_date;
      return r.ms_done && r.ms_date && b ? [{ code: r.code, b, a: r.ms_date }] : [];
    });
    const variance = new Map<string, number>();
    if (pairs.length > 0) {
      const v = await this.db.tx.$queryRaw<{ code: string; wd: number | null }[]>(Prisma.sql`
        SELECT u.c AS code, cal_workdays_between(u.b::date, u.a::date) AS wd
        FROM unnest(${pairs.map((p) => p.code)}::text[], ${pairs.map((p) => p.b)}::text[], ${pairs.map((p) => p.a)}::text[]) AS u(c, b, a)`);
      for (const x of v) if (x.wd !== null) variance.set(x.code, Number(x.wd));
    }
    const byCode = new Map(stages.map((s) => [s.code, s]));
    const current = stages.find((r) => !stageDone(r) && !stageNa(r));
    const nodes: Record<string, unknown>[] = [];
    const milestone = (r: StageRow): Record<string, unknown> => ({
      code: r.code,
      kind: 'milestone',
      name_en: r.name_en,
      name_ar: r.name_ar,
      state: stageDone(r) ? 'done' : stageNa(r) ? 'na' : r === current ? (Number(r.late) > 0 ? 'late' : 'current') : 'planned',
      progress: stageDone(r) ? 1 : Number(r.total) > 0 ? Math.min(1, Number(r.done) / Number(r.total)) : 0,
      actual_date: r.ms_done ? r.ms_date : null,
      baseline_date: baselines.find((b) => b.milestone_code === r.code)?.baseline_date ?? null,
      planned_date: null,
      variance_wd: variance.get(r.code) ?? null,
      lock_reasons: [],
      shifted_by_suspension: false,
    });
    const gate = (g: (typeof gates)[number]): Record<string, unknown> => {
      const from = byCode.get(g.from_code);
      const to = byCode.get(g.to_code);
      const fromOk = !from || stageDone(from) || stageNa(from);
      const open = g.gate_status === 'open';
      const state = to && stageDone(to) ? 'done' : to && stageNa(to) && fromOk ? 'na' : fromOk && (open || g.gate_status === 'na') ? 'current' : 'locked';
      return {
        code: g.link_code,
        kind: 'gate',
        name_en: g.name_en,
        name_ar: g.name_ar,
        state,
        progress: state === 'done' ? 1 : 0,
        actual_date: g.gate_date ?? (from && from.ms_done ? from.ms_date : null),
        baseline_date: null,
        planned_date: null,
        variance_wd: null,
        lock_reasons: fromOk && !open && g.gate_status !== 'na' && Array.isArray(g.reasons) ? g.reasons : [],
        shifted_by_suspension: g.shifted === true,
      };
    };
    for (const st of stages) {
      for (const g of gates.filter((x) => x.to_code === st.code)) nodes.push(gate(g));
      nodes.push(milestone(st));
    }
    return nodes;
  }

  // ------------------------------------------------------------------ GET /sites/{id}/tasks
  async tasks(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.requireRegions('sites', 'view');
    const site = await this.siteRow(regions, id);
    if (!site) throw problems.notFound('The site does not exist or is not visible to you.');
    const stream = oneParam(q, 'stream');
    if (stream !== undefined) await this.requireGroup('stream', stream, site.workflow_id);
    const view = oneParam(q, 'view');
    if (view !== undefined) await this.requireGroup('view', view, site.workflow_id);
    const stages = await this.db.tx.$queryRaw<{ id: string; code: string; stream_code: string | null; name_en: string; name_ar: string | null }[]>(Prisma.sql`
      SELECT id::text AS id, code, stream_code, name_en, name_ar FROM stage_definitions
      WHERE workflow_id = ${site.workflow_id}::uuid AND is_active ${stream ? Prisma.sql`AND stream_code = ${stream}` : Prisma.empty} ${stageInView(view, 'stage_definitions.id')} ORDER BY seq`);
    // F3 (0.15.31): the AND/OR filter of a saved view of the task list (screen site-tasks), compiled on the server
    const adv = await this.filters.fromQuery('site-tasks', q);
    const rows = await this.view.rows(taskSelect(
      Prisma.sql`t.site_id = ${site.id}::uuid ${stream ? Prisma.sql`AND st.stream_code = ${stream}` : Prisma.empty} ${inView(view, 'td.id')} ${adv ? Prisma.sql`AND ${adv}` : Prisma.empty}`,
      Prisma.sql`ORDER BY st.seq, td.sort_order, td.code`,
    ));
    const summaries = await this.view.withLockReasons(rows);
    await this.attachRegisterFields(auth, site.id, site.region_id, summaries);
    const byStage = new Map<string, TaskSummaryDto[]>();
    for (const t of summaries) {
      const list = byStage.get(t.stage_code) ?? [];
      list.push(t);
      byStage.set(t.stage_code, list);
    }
    const streams = (await this.streamsOf([site.workflow_id])).get(site.workflow_id) ?? [];
    const views = (await this.viewsOf([site.workflow_id])).get(site.workflow_id) ?? [];
    return {
      workflow_version: site.workflow_version,
      streams,
      views,
      stages: stages.map((st) => ({ code: st.code, stream_code: st.stream_code, name_en: st.name_en, name_ar: st.name_ar, tasks: byStage.get(st.code) ?? [] })),
    };
  }
  /**
   * Write-through fields (spec 2.7, migration 0029): the register fields a task row shows. The value is read from the current record of the source
   * register (the view keeps no copy) and the descriptor says how to edit it: with the register's own endpoints, so permissions, the Entry / Review /
   * Approve path and the audit are the register's. A register the caller cannot view is left out.
   */
  private async attachRegisterFields(auth: AuthContext, siteId: string, region: number, tasks: TaskSummaryDto[]): Promise<void> {
    const codes = [...new Set(tasks.map((t) => t.task_code))];
    if (codes.length === 0) return;
    const src = await this.db.tx.$queryRaw<{ task_code: string; register_key: string; record_type: string | null; field_code: string; master_col: string | null; label_en: string | null;
      label_ar: string | null; f_label_en: string | null; f_label_ar: string | null; f_type: string | null; f_options: unknown; f_derived: boolean; module_key: string }[]>(Prisma.sql`
      SELECT x.task_code, x.register_key, x.record_type, x.field_code, x.master_col, x.label_en, x.label_ar, f.label_en AS f_label_en, f.label_ar AS f_label_ar,
        f.field_type AS f_type, f.options AS f_options, coalesce(f.derived, false) AS f_derived, d.module_key
      FROM task_field_sources x JOIN register_definitions d ON d.register_key = x.register_key AND d.is_active AND d.enabled
      LEFT JOIN register_fields f ON f.register_key = x.register_key AND f.code = x.field_code AND f.is_active
      WHERE x.is_active AND x.task_code = ANY(${codes}::text[]) ORDER BY x.task_code, x.sort_order`);
    if (src.length === 0) return;
    const records = new Map<string, Record<string, unknown>[]>();
    const canCreate = new Map<string, boolean>();
    for (const key of new Set(src.map((r) => r.register_key))) {
      const module = src.find((r) => r.register_key === key)?.module_key as string;
      if (!(await this.access.hasGrant(auth, module, 'view'))) continue;
      const list = (await this.registers.listRecords(auth, key, { site_id: siteId, limit: '50' })).items as Record<string, unknown>[];
      records.set(key, list.filter((r) => r.state !== 'voided'));
      const create = await this.access.regions(module, 'create');
      canCreate.set(key, create === null || create.includes(region));
    }
    for (const t of tasks) {
      const fields = src.filter((r) => r.task_code === t.task_code && records.has(r.register_key)).map((r) => {
        const rec = records.get(r.register_key)?.find((x) => (r.record_type === null || x.record_type === r.record_type)) ?? null;
        const actions = (rec?.allowed_actions as string[] | undefined) ?? [];
        const party = r.field_code === 'external_party_id';
        const value = rec ? (party ? ((rec.external_party as { name?: string } | undefined)?.name ?? null) : ((rec.data as Record<string, unknown>)[r.field_code] ?? null)) : null;
        // a value the system fills (Q45 approval fields, Q113 BU from the CW part's submission) is shown, never typed
        const editVia = r.f_derived ? 'none' : !rec ? (canCreate.get(r.register_key) ? 'create' : 'none') : actions.includes('edit') ? 'patch' : actions.includes('new_version') ? 'new_version' : 'none';
        return {
          code: r.field_code,
          label_en: r.label_en ?? r.f_label_en ?? r.field_code,
          label_ar: r.label_ar ?? r.f_label_ar,
          type: party ? 'party' : (r.f_type === 'external_team' ? 'text' : (r.f_type ?? 'text')),
          ...(Array.isArray(r.f_options) ? { options: (r.f_options as string[]).map((v) => ({ value: v, label_en: v })) } : {}),
          master_column: r.master_col,
          value,
          editable: editVia !== 'none',
          edit_via: editVia,
          source: {
            register_key: r.register_key,
            record_type: r.record_type,
            site_id: siteId,
            record_id: rec ? (rec.id as string) : null,
            entity_id: rec ? (rec.entity_id as string) : null,
            record_state: rec ? (rec.state as string) : null,
            record_version: rec ? (rec.version as number) : null,
            field: party ? 'external_party_id' : `data.${r.field_code}`,
          },
        };
      });
      if (fields.length > 0) t.register_fields = fields;
    }
  }

  /**
   * Dashboard site health list read (contract 0.15.9999, GET /dashboard/site-health): every active, non-cancelled site in the
   * caller's dashboard regions with its current stage column (col) and closed flag, plus the shared site-health inputs for the
   * open placed sites. Owned here with the sites queries (siteStageCtes) so the dashboard service adds no new raw SQL file.
   */
  async dashboardSiteHealth(regions: number[] | null, regionId: number | undefined, search: string | null) {
    const placed = await this.db.tx.$queryRaw<
      { site_id: string; site_code: string; site_name: string; region_id: number; col: string | null; closed: boolean }[]
    >(Prisma.sql`
      WITH vis AS (
        SELECT s.id, s.site_code, s.name, s.region_id, s.workflow_version_id, s.overall_status::text AS overall_status
        FROM sites s
        WHERE s.is_active AND s.overall_status <> 'cancelled'
          ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}
          ${regionId === undefined ? Prisma.empty : Prisma.sql`AND s.region_id = ${regionId}::int`}
          ${search === null ? Prisma.empty : Prisma.sql`AND (s.site_code ILIKE ${search} ESCAPE '\' OR s.name ILIKE ${search} ESCAPE '\')`}
      ), ${siteStageCtes()}
      SELECT vis.id::text AS site_id, vis.site_code, vis.name AS site_name, vis.region_id,
        CASE WHEN vis.overall_status = 'completed' OR (coalesce(ss.all_done, false) AND coalesce(ss.has_work, false)) THEN NULL
          ELSE coalesce(ss.cur_stage, (SELECT st.code FROM stage_definitions st WHERE st.workflow_id = vis.workflow_version_id AND st.is_active ORDER BY st.seq LIMIT 1)) END AS col,
        (vis.overall_status = 'completed' OR (coalesce(ss.all_done, false) AND coalesce(ss.has_work, false))) AS closed
      FROM vis LEFT JOIN ss ON ss.site_id = vis.id`);
    const open = placed.filter((x) => !x.closed && x.col !== null);
    const inputs = await fetchSiteHealthInputs(this.db.tx, open.map((x) => ({ id: x.site_id, col: x.col! })), undefined, { healthOnly: true });
    return { placed, inputs };
  }

  /**
   * Site health score detail and weights (contract 0.15.0884, migration 0884): the four factors of one site and the editable
   * weights setting, read and written through the guarded database doors. Owned here with the sites queries so the dashboard
   * service adds no new raw SQL file. The list colour stays the thresholds store (0.15.9999); this score is a second reading.
   */
  private async siteHealthOne<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async siteHealthDetail(siteId: string, regions: number[] | null) {
    return this.siteHealthOne<unknown>(Prisma.sql`SELECT site_health_detail(${siteId}::uuid, ${regions}::int[]) AS r`);
  }

  private async siteHealthWeightsDto(j: Record<string, unknown>) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by as string}::uuid`;
      updated_by = { id: j.updated_by as string, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version as number, tasks: j.tasks as number, docs: j.docs as number, snags: j.snags as number, delay: j.delay as number, updated_at: (j.updated_at as string | null) ?? null, updated_by };
  }

  async siteHealthWeights() {
    return this.siteHealthWeightsDto(await this.siteHealthOne<Record<string, unknown>>(Prisma.sql`SELECT site_health_weights_json() AS r`));
  }

  async saveSiteHealthWeights(b: { tasks: number; docs: number; snags: number; delay: number; reason: string }, version: number | null) {
    return this.siteHealthWeightsDto(
      await this.siteHealthOne<Record<string, unknown>>(
        Prisma.sql`SELECT admin_save_site_health_weights(${b.tasks}::int, ${b.docs}::int, ${b.snags}::int, ${b.delay}::int, ${b.reason}::text, ${version}::int) AS r`,
      ),
    );
  }

  // FEAT-02 site interventions (independent rollout model). V14-02: every
  // door first proves the sites action in the site's own region and the
  // site/named project inside the caller's project scope (the database
  // door repeats the same check); a contractors/vendors portal account
  // never passes. An out-of-scope site answers 404, never a revealing 403.
  private async requireInterventionSite(
    auth: AuthContext, siteId: string, action: 'view' | 'edit', projectId?: string,
  ): Promise<void> {
    if (auth.state.portalMember || auth.state.external) {
      throw new ProblemException(403, 'action_forbidden',
        { detail: 'A contractors/vendors portal account cannot use site interventions.' });
    }
    const regions = await this.access.requireRegions('sites', action);
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound('The site does not exist or is not visible to you.');
    const rows = await this.db.tx.$queryRaw<{ region_id: number; project_id: string | null }[]>(
      Prisma.sql`SELECT region_id, project_id::text AS project_id FROM sites WHERE id = ${siteId}::uuid`);
    const site = rows[0];
    if (!site || (regions !== null && !regions.includes(site.region_id))) {
      throw problems.notFound('The site does not exist or is not visible to you.');
    }
    if (site.project_id && !(await this.access.projectVisible(site.project_id, 'sites', action))) {
      throw problems.notFound('The site does not exist or is not visible to you.');
    }
    if (projectId && !(await this.access.projectVisible(projectId, 'sites', action))) {
      throw problems.notFound('The project does not exist or is not visible to you.');
    }
  }
  async interventions(auth: AuthContext, siteId: string) {
    await this.requireInterventionSite(auth, siteId, 'view');
    return this.interventionsJson(siteId);
  }
  private async interventionsJson(siteId: string) {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.site_interventions_json(${siteId}::uuid) AS j`);
    const j = r[0]!.j as { settings: InterventionSettings;
      items: { seq_no: number; discipline: string; status: string }[] };
    return { ...j, effective_max_open: effectiveMaxOpen(j.settings),
      next_seq: nextSeq(j.items.map((i) => i.seq_no)), open_statuses: [...OPEN_STATUSES] };
  }
  /** FEAT-02 write door on PATCH /sites/:id: {intervention: {action:
   *  'open', reason, discipline, scenario, planned_start, planned_finish,
   *  ...}} opens; {intervention: {action: 'transition', id, status,
   *  reason}} moves one. Both delegate to the doors below unchanged, so
   *  permission, scope and Settings-cap checks are identical. */
  async interventionPatch(auth: AuthContext, siteId: string, raw: unknown) {
    const b = parse(z.object({
      intervention: z.object({ action: z.enum(['open', 'transition']) }).passthrough(),
    }).strict(), raw);
    const { action, ...rest } = b.intervention as { action: string; id?: unknown };
    if (action === 'open') return this.interventionOpen(auth, siteId, rest);
    const { id, ...move } = rest;
    if (typeof id !== 'string') {
      throw problems.validation([{ path: '/intervention/id', code: 'required',
        message: 'The intervention id is required for a transition.' }]);
    }
    return this.interventionTransition(auth, siteId, id, move);
  }
  async interventionOpen(auth: AuthContext, siteId: string, raw: unknown) {
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(1000),
      discipline: z.enum(['civil', 'power', 'rf', 'transmission', 'core', 'it', 'other']).default('other'),
      scenario: z.enum(['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation', 'upgrade']).default('new_build'),
      project_id: z.string().uuid().optional(), programme_id: z.string().uuid().optional(),
      workflow_version_id: z.string().uuid().optional(), trigger_ref: z.string().max(200).optional(),
      planned_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      planned_finish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).strict(), raw);
    const { reason, ...p } = b;
    await this.requireInterventionSite(auth, siteId, 'edit', b.project_id);
    const cur = await this.interventionsJson(siteId);
    const openFor = cur.items.filter((i) => i.discipline === b.discipline
      && (OPEN_STATUSES as readonly string[]).includes(i.status)).length;
    const verdict = canOpenIntervention(cur.settings, b.discipline, b.scenario, openFor);
    if (!verdict.ok) {
      throw problems.validation([{ path: '/discipline', code: 'invalid', message: verdict.message }]);
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.site_intervention_open(${siteId}::uuid, ${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
  async interventionTransition(auth: AuthContext, siteId: string, id: string, raw: unknown) {
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(1000),
      status: z.enum(['planned', 'open', 'on_air', 'handed_over', 'closed', 'cancelled']),
    }).strict(), raw);
    // A caller with no sites edit anywhere is refused 403 about their own
    // permission before any row is read; an editor of another region then
    // gets the same 404 as an unknown intervention (no existence leak).
    if (auth.state.portalMember || auth.state.external) {
      throw new ProblemException(403, 'action_forbidden',
        { detail: 'A contractors/vendors portal account cannot use site interventions.' });
    }
    await this.access.requireRegions('sites', 'edit');
    if (!uuidSchema.safeParse(siteId).success || !uuidSchema.safeParse(id).success) {
      throw problems.notFound('The intervention does not exist or is not visible to you.');
    }
    const owner = await this.db.tx.$queryRaw<{ site_id: string; project_id: string | null }[]>(
      Prisma.sql`SELECT site_id::text AS site_id, project_id::text AS project_id FROM site_interventions WHERE id = ${id}::uuid AND site_id = ${siteId}::uuid`);
    if (!owner[0]) throw problems.notFound('The intervention does not exist or is not visible to you.');
    await this.requireInterventionSite(auth, owner[0].site_id, 'edit', owner[0].project_id ?? undefined);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.site_intervention_transition(${id}::uuid, ${b.status}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

}
