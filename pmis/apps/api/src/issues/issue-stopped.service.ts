import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { parse } from '../common/zod';

/** The list codes of the uplink cause (migration 0168 lists IssueCategory and BlockerReason; codes never change). */
const UPLINK_CATEGORY = 'Telecom';
const UPLINK_REASON = 'Uplink Site Not Ready';
const reason = z.string().trim().min(3).max(500);
const taskCodeSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/, 'Not a task code.');
const mapSchema = z.object({ category: z.string().trim().min(1).max(80), reason: z.string().trim().max(80).nullable().optional(), is_active: z.boolean().default(true), why: reason }).strict();

/**
 * 0171 (contract 0.15.87): the "stopped at" issue rows are COMPUTED, never stored. A site is stopped when it is not finished (not completed or cancelled,
 * On-Air milestone not approved) and has at least one open task that is late (the SLA colour red, the same rule as the My Work "late" bucket) or blocked
 * (rejected or suspended). The row shows the LATEST such task in workflow order (stage sequence, then task order), owner decision 20:18.
 * 0.15.4153: an in-delivery site whose uplink site (Master L, a site code of the file) is not On-Air is stopped by that cause as well, category Telecom, reason
 * Uplink Site Not Ready; still one row per site. Category and reason of a task come from the editable map issue_task_map (Settings), never from a hidden rule. A row closes by itself when the cause is gone.
 */
@Injectable()
export class IssueStoppedService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /issues/stopped-rows (read only, the caller's Issues regions). */
  async rows(auth: AuthContext): Promise<unknown> {
    void auth;
    const regions = await this.access.requireRegions('issues', 'view');
    const scope = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
    const items = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      WITH open_t AS (
        SELECT t.site_id, t.id AS task_id, td.code AS task_code, td.name_en, td.name_ar, st.code AS stage_code, st.name_en AS stage_name, st.seq, td.sort_order,
               t.state::text AS state, sl.colour, sl.elapsed,
               CASE WHEN t.state IN ('rejected', 'suspended') THEN t.state::text ELSE 'late' END AS why
        FROM task_instances t
        JOIN sites s ON s.id = t.site_id
        JOIN task_definitions td ON td.id = t.task_def_id
        JOIN stage_definitions st ON st.id = td.stage_id
        LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
        LEFT JOIN LATERAL (
          SELECT x.elapsed, sla_colour(x.elapsed, r.min_working_days, r.max_working_days) AS colour
          FROM (SELECT CASE WHEN t.sla_start_date IS NULL OR r.id IS NULL THEN NULL
                            ELSE cal_workdays_between(t.sla_start_date, cal_today(), r.calendar_id) END AS elapsed) x
        ) sl ON true
        WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended')
          AND NOT td.is_milestone_task
          AND s.overall_status NOT IN ('completed', 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM task_instances m JOIN task_definitions md ON md.id = m.task_def_id
                          WHERE m.site_id = t.site_id AND md.code = 'MS6' AND m.state = 'approved')
          AND (t.state IN ('rejected', 'suspended') OR sl.colour = 'red')
          ${scope}
      ), latest AS (
        SELECT DISTINCT ON (site_id) * FROM open_t ORDER BY site_id, seq DESC, sort_order DESC, task_code DESC
      )
      SELECT s.id AS site_id, s.site_code, l.task_id, l.task_code, l.name_en AS task_name_en, l.name_ar AS task_name_ar, l.stage_code, l.stage_name, l.state, l.why,
             l.elapsed AS working_days_elapsed,
             coalesce(m.category, 'Other') AS category, m.reason AS blocker_reason, (m.task_code IS NULL OR NOT m.is_active) AS not_classified,
             (SELECT count(*)::int FROM open_t o WHERE o.site_id = l.site_id) AS open_blocking_tasks
      FROM latest l
      JOIN sites s ON s.id = l.site_id
      LEFT JOIN issue_task_map m ON m.task_code = l.task_code AND m.is_active
      ORDER BY s.site_code`);
    // 0.15.4153: a site whose uplink site is not On-Air is stopped by that cause too. One row per site: a site that already has a late or blocked task keeps its
    // task row and gains the uplink fields; any other in-delivery site gets an uplink row. Computed here, never stored, so there is no duplicate and the row
    // closes by itself when the uplink site reaches On-Air (MS6 approved), the site finishes, or its uplink site is changed.
    const uplinks = await this.db.tx.$queryRaw<Array<{ site_id: string; site_code: string; uplink_site_code: string; uplink_site_name: string }>>(Prisma.sql`
      SELECT s.id AS site_id, s.site_code, u.site_code AS uplink_site_code, u.name AS uplink_site_name
      FROM sites s
      JOIN sites u ON upper(btrim(u.site_code)) = upper(btrim(s.uplink_site)) AND u.id <> s.id
      WHERE s.is_active AND s.overall_status NOT IN ('completed', 'cancelled')
        AND NOT EXISTS (SELECT 1 FROM task_instances m JOIN task_definitions md ON md.id = m.task_def_id
                        WHERE m.site_id = s.id AND md.code = 'MS6' AND m.state = 'approved')
        AND NOT EXISTS (SELECT 1 FROM task_instances m JOIN task_definitions md ON md.id = m.task_def_id
                        WHERE m.site_id = u.id AND md.code = 'MS6' AND m.state = 'approved')
        ${scope}
      ORDER BY s.site_code, u.site_code`);
    const bySite = new Map<string, { site_id: string; uplink_site_code: string; uplink_site_name: string }>();
    for (const u of uplinks) if (!bySite.has(u.site_code)) bySite.set(u.site_code, u);
    const rows: Array<Record<string, unknown>> = items.map((i) => {
      const u = bySite.get(String(i.site_code));
      if (!u) return { ...i, uplink_not_ready: false, uplink_site_code: null, uplink_site_name: null };
      bySite.delete(String(i.site_code));
      return { ...i, uplink_not_ready: true, uplink_site_code: u.uplink_site_code, uplink_site_name: u.uplink_site_name };
    });
    for (const [site_code, u] of bySite) {
      rows.push({
        site_id: u.site_id, site_code, task_id: null, task_code: null, task_name_en: null, task_name_ar: null, stage_code: null, stage_name: null, state: 'uplink_not_ready', why: 'uplink_not_ready',
        working_days_elapsed: null, category: UPLINK_CATEGORY, blocker_reason: UPLINK_REASON, not_classified: false, open_blocking_tasks: 0,
        uplink_not_ready: true, uplink_site_code: u.uplink_site_code, uplink_site_name: u.uplink_site_name,
      });
    }
    rows.sort((x, y) => String(x.site_code).localeCompare(String(y.site_code)));
    return { items: rows, counts: { total: rows.length, not_classified: rows.filter((i) => i.not_classified === true).length, uplink_not_ready: rows.filter((i) => i.uplink_not_ready === true).length } };
  }

  /**
   * GET /issues/stage-causes (read only, the caller's Issues regions). Dashboard card "Issues by cause" (dashboard decision 6, item 2).
   * EVERY in-delivery site (not completed or cancelled, On-Air milestone MS6 not approved) that has an open task gets ONE row: its cause is the stopped task
   * (latest late or blocked task, exactly the rule of `rows`) or, when nothing is late or blocked, its current task (the first open task in workflow order,
   * state `on_track`). Category and reason come from the same editable map and the same Settings lists (IssueCategory, BlockerReason) the manual Issues register uses,
   * and the manual open issues are counted per category beside them, so the card has one set of categories. Counts, never a stored row.
   */
  async stageCauses(auth: AuthContext, regionId?: string): Promise<unknown> {
    void auth;
    const regions = await this.access.requireRegions('issues', 'view');
    const scope = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
    // The dashboard region filter only narrows (an id the caller may not see gives an empty answer, never more rows).
    const only = /^[1-9][0-9]{0,8}$/.test(regionId ?? '') ? Prisma.sql`AND s.region_id = ${Number(regionId)}` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      WITH open_all AS (
        SELECT t.site_id, td.code AS task_code, td.name_en, td.name_ar, st.code AS stage_code, st.name_en AS stage_name, st.seq, td.sort_order, t.state::text AS state,
               (t.state IN ('rejected', 'suspended') OR sl.colour = 'red') AS stopped
        FROM task_instances t
        JOIN sites s ON s.id = t.site_id
        JOIN task_definitions td ON td.id = t.task_def_id
        JOIN stage_definitions st ON st.id = td.stage_id
        LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
        LEFT JOIN LATERAL (
          SELECT sla_colour(x.elapsed, r.min_working_days, r.max_working_days) AS colour
          FROM (SELECT CASE WHEN t.sla_start_date IS NULL OR r.id IS NULL THEN NULL
                            ELSE cal_workdays_between(t.sla_start_date, cal_today(), r.calendar_id) END AS elapsed) x
        ) sl ON true
        WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended')
          AND NOT td.is_milestone_task
          AND s.overall_status NOT IN ('completed', 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM task_instances m JOIN task_definitions md ON md.id = m.task_def_id
                          WHERE m.site_id = t.site_id AND md.code = 'MS6' AND m.state = 'approved')
          ${scope} ${only}
      ), stopped_pick AS (
        SELECT DISTINCT ON (site_id) *, CASE WHEN state IN ('rejected', 'suspended') THEN 'blocked' ELSE 'late' END AS cause_state
        FROM open_all WHERE stopped ORDER BY site_id, seq DESC, sort_order DESC, task_code DESC
      ), current_pick AS (
        SELECT DISTINCT ON (site_id) *, 'on_track'::text AS cause_state
        FROM open_all o WHERE NOT EXISTS (SELECT 1 FROM stopped_pick p WHERE p.site_id = o.site_id) ORDER BY site_id, seq ASC, sort_order ASC, task_code ASC
      ), picked AS (SELECT * FROM stopped_pick UNION ALL SELECT * FROM current_pick)
      SELECT s.site_code, p.task_code, p.name_en AS task_name_en, p.name_ar AS task_name_ar, p.stage_code, p.stage_name, p.cause_state,
             coalesce(m.category, 'Other') AS category, m.reason AS blocker_reason
      FROM picked p
      JOIN sites s ON s.id = p.site_id
      LEFT JOIN issue_task_map m ON m.task_code = p.task_code AND m.is_active
      ORDER BY s.site_code`);
    const manual = await this.db.tx.$queryRaw<Array<{ category: string | null; n: number }>>(Prisma.sql`
      SELECT nullif(r.data ->> 'issue_category', '') AS category, count(*)::int AS n
      FROM register_records r JOIN sites s ON s.id = r.site_id
      WHERE r.register_key = 'issues' AND r.is_current AND s.overall_status NOT IN ('cancelled')
        AND lower(coalesce(r.data ->> 'issue_status', '')) !~ '^(closed|resolved|done|cancel)'
        AND nullif(r.data ->> 'resolution_date', '') IS NULL
        ${scope} ${only}
      GROUP BY 1`);
    const labels = await this.db.tx.$queryRaw<Array<{ catalogue_code: string; code: string; label_en: string | null; label_ar: string | null }>>(Prisma.sql`
      SELECT catalogue_code, code, label_en, label_ar FROM list_values WHERE catalogue_code IN ('IssueCategory', 'BlockerReason')`);
    const label = (cat: string, code: string) => {
      const l = labels.find((x) => x.catalogue_code === cat && x.code === code);
      return { label_en: l?.label_en ?? code, label_ar: l?.label_ar ?? null };
    };
    const byCat = new Map<string, { code: string; computed: number; blocked: number; late: number; on_track: number; manual: number; site_codes: string[] }>();
    const slot = (code: string) => {
      let c = byCat.get(code);
      if (!c) byCat.set(code, (c = { code, computed: 0, blocked: 0, late: 0, on_track: 0, manual: 0, site_codes: [] }));
      return c;
    };
    const byReason = new Map<string, number>();
    for (const r of rows) {
      const c = slot(String(r.category));
      c.computed += 1;
      c[String(r.cause_state) as 'blocked' | 'late' | 'on_track'] += 1;
      c.site_codes.push(String(r.site_code));
      const rk = r.blocker_reason ? String(r.blocker_reason) : '';
      byReason.set(rk, (byReason.get(rk) ?? 0) + 1);
    }
    for (const m of manual) slot(m.category ?? 'Other').manual += m.n;
    const by_category = [...byCat.values()]
      .map((c) => ({ ...c, ...label('IssueCategory', c.code) }))
      .sort((a, b) => b.computed + b.manual - (a.computed + a.manual) || a.code.localeCompare(b.code));
    const by_reason = [...byReason.entries()]
      .map(([code, count]) => ({ code: code || null, count, ...(code ? label('BlockerReason', code) : { label_en: null, label_ar: null }) }))
      .sort((a, b) => b.count - a.count);
    const states = (k: 'blocked' | 'late' | 'on_track') => rows.filter((r) => r.cause_state === k).length;
    return { items: rows, by_category, by_reason, counts: { total: rows.length, blocked: states('blocked'), late: states('late'), on_track: states('on_track'), manual_open: manual.reduce((n, m) => n + m.n, 0) } };
  }

  /** GET /settings/issue-task-map: every task of the version in force with its category and reason (a missing row shows as Not classified). */
  async map(auth: AuthContext): Promise<unknown> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const items = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT td.code AS task_code, td.name_en, td.name_ar, st.code AS stage_code, st.seq AS stage_seq,
             m.category, m.reason AS blocker_reason, coalesce(m.is_active, false) AS is_active, (m.task_code IS NULL) AS not_classified
      FROM task_definitions td
      JOIN stage_definitions st ON st.id = td.stage_id
      LEFT JOIN issue_task_map m ON m.task_code = td.code
      WHERE td.workflow_id = sla_workflow() AND td.is_active AND NOT td.is_milestone_task
      ORDER BY st.seq, td.sort_order, td.code`);
    return { items, counts: { total: items.length, not_classified: items.filter((i) => i.not_classified === true).length } };
  }

  /** PUT /settings/issue-task-map/{task_code}: the audited door (Settings edit right, a reason). Nothing is deleted: a row is hidden with is_active=false. */
  async save(auth: AuthContext, taskCode: string, raw: unknown): Promise<unknown> {
    void auth;
    await this.access.requireAdmin('settings', 'edit');
    const code = parse(taskCodeSchema, taskCode);
    const b = parse(mapSchema, raw);
    const r = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`
      SELECT admin_issue_task_map_save(${code}::text, ${b.category}::text, ${b.reason ?? null}::text, ${b.is_active}::boolean, ${b.why}::text) AS r`);
    return r[0]!.r;
  }
}
