import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

interface MilestoneDto { code: string; name_en: string; name_ar: string | null; stream_code: string | null }
interface IssueDto { id: string; register_entity_id: string | null; title: string; status: string; raised_date: string; age_days: number; owner: string | null }
interface StoppedDto {
  task_id: string; task_code: string; task_name_en: string; task_name_ar: string | null; stage_name: string | null;
  why: string; working_days_elapsed: number | null; category: string; blocker_reason: string | null; open_blocking_tasks: number;
}

/**
 * 0.15.825 (item B5 of the A/B review): the weekly status DRAFT of one site,
 * assembled from what Sham PMIS already knows: the current and next milestone, the task progress, the open
 * issues and the computed stopped-at row (0.15.87). Read only: nothing is stored and nothing is sent; the engineer edits the text
 * before any use. Reads follow the Sites regions of the caller, like GET /status-updates; a site the caller may not see is a 404 (B3).
 */
@Injectable()
export class WeeklyDraftService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async draft(auth: AuthContext, siteId: string) {
    void auth;
    const regions = await this.access.requireRegions('sites', 'view');
    const sites = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT s.id::text, s.site_code, s.name, s.name_ar, s.region_id, s.workflow_version_id::text AS workflow_id,
             s.current_milestone, s.next_milestone
      FROM sites s WHERE s.id = ${siteId}::uuid AND s.is_active`);
    const site = sites[0];
    if (!site || (regions !== null && !regions.includes(site.region_id as number))) throw problems.notFound();

    const msCodes = [site.current_milestone, site.next_milestone].filter((c): c is string => typeof c === 'string' && c.length > 0);
    const msRows = msCodes.length
      ? await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
          SELECT st.code, st.name_en, st.name_ar, st.stream_code::text AS stream_code
          FROM stage_definitions st WHERE st.workflow_id = ${site.workflow_id}::uuid AND st.code = ANY(${msCodes}::text[])`)
      : [];
    const msByCode = new Map(msRows.map((r) => [r.code as string, r]));
    const ms = (code: unknown): MilestoneDto | null => {
      if (typeof code !== 'string' || !code) return null;
      const r = msByCode.get(code);
      return r
        ? { code, name_en: r.name_en as string, name_ar: (r.name_ar as string | null) ?? null, stream_code: (r.stream_code as string | null) ?? null }
        : { code, name_en: code, name_ar: null, stream_code: null };
    };

    // the same per-site progress rule as the site map: approved over applicable tasks that count toward the milestones
    const prog = await this.db.tx.$queryRaw<Array<{ total: number; done: number }>>(Prisma.sql`
      SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped'))::int AS total,
             count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')::int AS done
      FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id
      WHERE t.site_id = ${siteId}::uuid`);
    const total = prog[0]?.total ?? 0;
    const done = prog[0]?.done ?? 0;
    const progress = { done_tasks: done, total_tasks: total, progress_pct: total ? Math.round((done * 1000) / total) / 10 : null };

    const issues = await this.db.tx.$queryRaw<IssueDto[]>(Prisma.sql`
      SELECT i.id::text, (SELECT r.entity_id::text FROM register_records r WHERE r.id = i.register_record_id) AS register_entity_id, i.title, i.status::text, i.raised_date::text,
             (public.cal_today() - i.raised_date)::int AS age_days,
             coalesce(u.display_name, i.data ->> 'owner_text') AS owner
      FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id AS id, r.id AS register_record_id, r.site_id, r.data,
              coalesce(r.data ->> 'pending_issue', '?') AS title,
              (CASE WHEN lower(coalesce(r.data ->> 'issue_status', '')) ~ '^(closed|resolved|done|cancel)' THEN 'closed' WHEN lower(coalesce(r.data ->> 'issue_status', '')) ~ '^(in.?progress|ongoing|mitigat)' THEN 'in_progress' WHEN lower(coalesce(r.data ->> 'issue_status', '')) IN ('n/a', 'na') THEN 'na' ELSE 'open' END)::text AS status,
              (CASE WHEN r.data ->> 'raised_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.data ->> 'raised_date')::date END) AS raised_date,
              CASE WHEN r.data ->> 'owner_user' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r.data ->> 'owner_user')::uuid END AS owner_id
            FROM register_records r WHERE r.register_key = 'issues' AND r.state = 'approved' AND r.site_id IS NOT NULL ORDER BY r.entity_id, r.version_no DESC) i
      LEFT JOIN users u ON u.id = i.owner_id
      WHERE i.site_id = ${siteId}::uuid AND i.raised_date IS NOT NULL AND i.status IN ('open', 'in_progress')
      ORDER BY i.raised_date, i.id`);

    // the stopped-at row of 0.15.87 for this one site (computed, never stored): the latest late or blocked open task in workflow order
    const stoppedRows = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      WITH open_t AS (
        SELECT t.id AS task_id, td.code AS task_code, td.name_en, td.name_ar, st.name_en AS stage_name, st.seq, td.sort_order,
               t.state::text AS state, sl.colour, sl.elapsed,
               CASE WHEN t.state IN ('rejected', 'suspended') THEN t.state::text ELSE 'late' END AS why
        FROM task_instances t
        JOIN task_definitions td ON td.id = t.task_def_id
        JOIN stage_definitions st ON st.id = td.stage_id
        LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
        LEFT JOIN LATERAL (
          SELECT x.elapsed, sla_colour(x.elapsed, r.min_working_days, r.max_working_days) AS colour
          FROM (SELECT CASE WHEN t.sla_start_date IS NULL OR r.id IS NULL THEN NULL
                            ELSE cal_workdays_between(t.sla_start_date, cal_today(), r.calendar_id) END AS elapsed) x
        ) sl ON true
        WHERE t.site_id = ${siteId}::uuid
          AND t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended')
          AND NOT td.is_milestone_task
          AND (t.state IN ('rejected', 'suspended') OR sl.colour = 'red')
      ), latest AS (SELECT * FROM open_t ORDER BY seq DESC, sort_order DESC, task_code DESC LIMIT 1)
      SELECT l.task_id::text AS task_id, l.task_code, l.name_en AS task_name_en, l.name_ar AS task_name_ar, l.stage_name, l.why,
             l.elapsed::int AS working_days_elapsed,
             coalesce(m.category, 'Other') AS category, m.reason AS blocker_reason,
             (SELECT count(*)::int FROM open_t o) AS open_blocking_tasks
      FROM latest l LEFT JOIN issue_task_map m ON m.task_code = l.task_code AND m.is_active`);
    const stoppedRow = stoppedRows[0];
    // a completed, cancelled or on-air site is never stopped (the 0.15.87 rule)
    const active = await this.db.tx.$queryRaw<Array<{ stopped_ok: boolean }>>(Prisma.sql`
      SELECT (s.overall_status NOT IN ('completed', 'cancelled')
              AND NOT EXISTS (SELECT 1 FROM task_instances m JOIN task_definitions md ON md.id = m.task_def_id
                              WHERE m.site_id = s.id AND md.code = 'MS6' AND m.state = 'approved')) AS stopped_ok
      FROM sites s WHERE s.id = ${siteId}::uuid`);
    const stopped: StoppedDto | null = stoppedRow && (active[0]?.stopped_ok ?? false)
      ? {
          task_id: stoppedRow.task_id as string,
          task_code: stoppedRow.task_code as string,
          task_name_en: stoppedRow.task_name_en as string,
          task_name_ar: (stoppedRow.task_name_ar as string | null) ?? null,
          stage_name: (stoppedRow.stage_name as string | null) ?? null,
          why: stoppedRow.why as string,
          working_days_elapsed: (stoppedRow.working_days_elapsed as number | null) ?? null,
          category: stoppedRow.category as string,
          blocker_reason: (stoppedRow.blocker_reason as string | null) ?? null,
          open_blocking_tasks: stoppedRow.open_blocking_tasks as number,
        }
      : null;

    const ws = await this.db.tx.$queryRaw<{ ws: string }[]>`SELECT ((public.cal_today() - extract(dow FROM public.cal_today())::int)::date)::text AS ws`;
    const week_start = ws[0]!.ws;
    const week_end = (await this.db.tx.$queryRaw<{ we: string }[]>`SELECT ((${week_start}::date) + 6)::text AS we`)[0]!.we;

    const milestone_current = ms(site.current_milestone);
    const milestone_next = ms(site.next_milestone);
    const payload = {
      site: { id: site.id, site_code: site.site_code, name: site.name, name_ar: site.name_ar, region_id: site.region_id },
      week_start,
      week_end,
      milestone_current,
      milestone_next,
      progress,
      open_issues: issues,
      stopped_at: stopped,
    };
    return { ...payload, text_en: textEn(payload), text_ar: textAr(payload) };
  }
}

type Payload = {
  site: { site_code: unknown; name: unknown; name_ar: unknown };
  week_start: string; week_end: string;
  milestone_current: MilestoneDto | null; milestone_next: MilestoneDto | null;
  progress: { done_tasks: number; total_tasks: number; progress_pct: number | null };
  open_issues: IssueDto[]; stopped_at: StoppedDto | null;
};

const msLine = (m: MilestoneDto | null, ar: boolean): string => {
  if (!m) return ar ? 'لا يوجد' : 'none';
  const name = (ar ? m.name_ar : m.name_en) ?? m.name_en;
  return `${m.code} ${name}`;
};

function textEn(p: Payload): string {
  const lines = [
    `DRAFT weekly status - ${p.site.site_code} ${p.site.name} - week ${p.week_start} to ${p.week_end}`,
    `Current milestone: ${msLine(p.milestone_current, false)}; next: ${msLine(p.milestone_next, false)}.`,
    `Progress: ${p.progress.progress_pct === null ? 'not measurable yet' : `${p.progress.progress_pct}%`} (${p.progress.done_tasks} of ${p.progress.total_tasks} tasks approved).`,
  ];
  if (p.stopped_at) {
    lines.push(`Stopped at: ${p.stopped_at.task_code} ${p.stopped_at.task_name_en} (${p.stopped_at.why}${p.stopped_at.blocker_reason ? `, ${p.stopped_at.blocker_reason}` : ''}); ${p.stopped_at.open_blocking_tasks} blocking task(s).`);
  } else {
    lines.push('Not stopped.');
  }
  lines.push(p.open_issues.length
    ? `Open issues (${p.open_issues.length}): ${p.open_issues.map((i) => `${i.title} (${i.status}, ${i.age_days}d${i.owner ? `, ${i.owner}` : ''})`).join('; ')}.`
    : 'No open issues.');
  lines.push('DRAFT: edit before use. Assembled by Sham PMIS; nothing is sent automatically.');
  return lines.join('\n');
}

function textAr(p: Payload): string {
  const siteName = (p.site.name_ar as string | null) ?? p.site.name;
  const lines = [
    `مسودة التقرير الأسبوعي - ${p.site.site_code} ${siteName} - أسبوع ${p.week_start} إلى ${p.week_end}`,
    `المرحلة الحالية: ${msLine(p.milestone_current, true)}؛ التالية: ${msLine(p.milestone_next, true)}.`,
    `نسبة الإنجاز: ${p.progress.progress_pct === null ? 'لا تُقاس بعد' : `${p.progress.progress_pct}%`} (${p.progress.done_tasks} من ${p.progress.total_tasks} مهمة معتمدة).`,
  ];
  if (p.stopped_at) {
    const taskName = p.stopped_at.task_name_ar ?? p.stopped_at.task_name_en;
    const why = p.stopped_at.why === 'late' ? 'متأخرة' : p.stopped_at.why === 'rejected' ? 'مرفوضة' : 'معلقة';
    lines.push(`متوقف عند: ${p.stopped_at.task_code} ${taskName} (${why}${p.stopped_at.blocker_reason ? `، ${p.stopped_at.blocker_reason}` : ''})؛ ${p.stopped_at.open_blocking_tasks} مهمة معطلة.`);
  } else {
    lines.push('غير متوقف.');
  }
  lines.push(p.open_issues.length
    ? `المشاكل المفتوحة (${p.open_issues.length}): ${p.open_issues.map((i) => `${i.title} (${i.status === 'open' ? 'مفتوحة' : 'قيد المعالجة'}، ${i.age_days} يوم${i.owner ? `، ${i.owner}` : ''})`).join('؛ ')}.`
    : 'لا مشاكل مفتوحة.');
  lines.push('مسودة: تُعدَّل قبل الاستخدام. جُمعت في Sham PMIS ولا تُرسَل تلقائيًا.');
  return lines.join('\n');
}
