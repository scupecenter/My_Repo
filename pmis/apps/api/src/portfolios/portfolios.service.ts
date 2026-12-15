import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DashboardService } from '../dashboard/dashboard.service';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
const HEALTHS = ['on_track', 'at_risk', 'off_track'] as const;
const prioritySchema = z.enum(PRIORITIES);
const healthSchema = z.enum(HEALTHS);

const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  owner_id: z.guid(),
}).strict();
const updateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  owner_id: z.guid(),
}).strict();
const siteSchema = z.object({
  site_id: z.guid(),
  priority: prioritySchema.optional(),
  owner_id: z.guid().nullable().optional(),
}).strict();
const setSiteSchema = z.object({
  priority: prioritySchema.optional(),
  owner_id: z.guid().nullable().optional(),
}).strict().refine((b) => b.priority !== undefined || b.owner_id !== undefined, 'Send priority or owner_id.');
const statusSchema = z.object({
  health: healthSchema,
  summary: z.string().trim().min(1).max(4000),
}).strict();

interface RagThresholds { enabled: boolean; green: number; amber: number }
type Rag = 'on_track' | 'at_risk' | 'off_track' | null;

/** The RAG colour of a figure, from the saved progress-RAG thresholds (the SPI item, higher is better). Uncoloured when the admin never turned it on. */
function ragOf(spi: number | null, t: RagThresholds | null): Rag {
  if (spi === null || t === null || !t.enabled) return null;
  if (spi >= t.green) return 'on_track';
  if (spi >= t.amber) return 'at_risk';
  return 'off_track';
}

const ref = (id: string | null, name: string | null, emp: string | null) =>
  id === null ? null : { id, display_name: name ?? '', employee_id: emp?.trim() ?? null };

export interface PortfolioSiteRowDto {
  site: { id: string; code: string; name: string; region_id: number };
  status: string;
  phase: string | null;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  rag: Rag;
  priority: string;
  owner: { id: string; display_name: string; employee_id: string | null } | null;
  start_date: string | null;
  end_date: string | null;
  open_tasks: number;
  overdue_tasks: number;
}

export interface PortfolioStatusDto {
  id: string;
  week_start: string;
  health: string;
  summary: string;
  author: { id: string; display_name: string; employee_id: string | null } | null;
  created_at: string;
}

export interface PortfolioSummaryDto {
  /** Operational site grouping only; the project portfolio model is pmo_portfolios (#3913). */
  grouping_kind: 'operational_site_group';
  id: string;
  name: string;
  description: string | null;
  owner: { id: string; display_name: string; employee_id: string | null } | null;
  site_count: number;
  latest_status: PortfolioStatusDto | null;
  version: number;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
}

export interface PortfolioDetailDto extends PortfolioSummaryDto {
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  rag: Rag;
  rows: PortfolioSiteRowDto[];
  status_updates: PortfolioStatusDto[];
}

/**
 * FT-02 (contract 0.15.4253): operational site groups — named groupings of sites for leadership roll-up
 * reporting. Operational only: never the project portfolio model (pmo_portfolios, #3913).
 * A portfolio holds no progress of its own. The grid rolls each member site up from the Project Status engine
 * (dash_project_status, group_by 'site': progress %, planned %, SPI) plus the site's own row, its open-task
 * workload and its task dates; the RAG colour uses the saved progress-RAG thresholds. Reads need dashboard.view;
 * the grid is cut to the caller's dashboard regions. Writes go through the portfolio_* doors and need a dashboard
 * editor (a System Admin, or a delegation covering dashboard edit).
 */
@Injectable()
export class PortfoliosService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dash: DashboardService,
  ) {}

  private async canEdit(): Promise<boolean> {
    return this.access.isAdmin('dashboard', 'edit');
  }

  private async ragThresholds(): Promise<RagThresholds | null> {
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>`SELECT progress_rag_json() AS j`;
    const items = ((r[0]?.j ?? {}) as Json).items as { code: string; enabled: boolean; green: number; amber: number }[] | undefined;
    const spi = items?.find((x) => x.code === 'spi');
    return spi ? { enabled: spi.enabled, green: Number(spi.green), amber: Number(spi.amber) } : null;
  }

  private async latestStatus(portfolioId: string): Promise<PortfolioStatusDto | null> {
    const r = await this.db.tx.$queryRaw<{
      id: string; week_start: string; health: string; summary: string; created_at: Date;
      aid: string | null; aname: string | null; aemp: string | null;
    }[]>`
      SELECT u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp,
        p.id::text AS id, p.week_start::text AS week_start, p.health, p.summary, p.created_at
      FROM portfolio_status_updates p LEFT JOIN users u ON u.id = p.author_id
      WHERE p.portfolio_id = ${portfolioId}::uuid ORDER BY p.week_start DESC, p.created_at DESC LIMIT 1`;
    const x = r[0];
    return x ? { id: x.id, week_start: x.week_start, health: x.health, summary: x.summary, author: ref(x.aid, x.aname, x.aemp), created_at: x.created_at.toISOString() } : null;
  }

  private async summaries(ids?: string[]): Promise<PortfolioSummaryDto[]> {
    const edit = await this.canEdit();
    const rows = await this.db.tx.$queryRaw<{
      id: string; name: string; description: string | null; version: number; created_at: Date; updated_at: Date;
      oid: string; oname: string; oemp: string | null; site_count: number;
    }[]>(Prisma.sql`
      SELECT p.id::text AS id, p.name, p.description, p.version::int AS version, p.created_at, p.updated_at,
        p.owner_id::text AS oid, u.display_name AS oname, trim(u.employee_id) AS oemp,
        (SELECT count(*)::int FROM portfolio_sites ps WHERE ps.portfolio_id = p.id) AS site_count
      FROM portfolios p JOIN users u ON u.id = p.owner_id
      ${ids ? Prisma.sql`WHERE p.id = ANY(${ids}::uuid[])` : Prisma.empty}
      ORDER BY p.name`);
    return Promise.all(rows.map(async (p) => ({
      grouping_kind: 'operational_site_group' as const,
      id: p.id, name: p.name, description: p.description,
      owner: { id: p.oid, display_name: p.oname, employee_id: p.oemp?.trim() ?? null },
      site_count: p.site_count, latest_status: await this.latestStatus(p.id),
      version: p.version, can_edit: edit,
      created_at: p.created_at.toISOString(), updated_at: p.updated_at.toISOString(),
    })));
  }

  /** GET /portfolios: every portfolio, with its site count and its latest status update. No progress here — the roll-up is computed on the detail. */
  async list(auth: AuthContext): Promise<{ items: PortfolioSummaryDto[] }> {
    await this.access.requireModuleView(auth, 'dashboard');
    return { items: await this.summaries() };
  }

  /** GET /portfolios/{id}: the roll-up grid — one row per member site in the caller's dashboard regions. */
  async get(auth: AuthContext, id: string): Promise<PortfolioDetailDto> {
    await this.access.requireModuleView(auth, 'dashboard');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const regions = await this.access.requireRegions('dashboard', 'view');
    const found = await this.summaries([id]);
    const head = found[0];
    if (!head) throw problems.notFound();
    const members = await this.db.tx.$queryRaw<{
      id: string; code: string; name: string; region_id: number; status: string; phase: string | null;
      priority: string; row_owner: string | null; row_owner_name: string | null; row_owner_emp: string | null;
    }[]>(Prisma.sql`
      SELECT s.id::text AS id, s.site_code AS code, s.name, s.region_id::int AS region_id, s.overall_status::text AS status, s.project_phase AS phase,
        ps.priority, ps.owner_id::text AS row_owner, u.display_name AS row_owner_name, trim(u.employee_id) AS row_owner_emp
      FROM portfolio_sites ps JOIN sites s ON s.id = ps.site_id LEFT JOIN users u ON u.id = ps.owner_id
      WHERE ps.portfolio_id = ${id}::uuid
      ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}
      ORDER BY s.site_code`);
    const ids = members.map((m) => m.id);
    // The Project Status engine, scoped to exactly these sites: one run gives the portfolio card and the per-site rows.
    let card: Json = {};
    let psRows: { key: string; progress_pct: number | null; planned_pct: number | null; spi: number | null }[] = [];
    if (ids.length > 0) {
      const excl = await this.dash.excludeOverrides({});
      const out = await this.dash.withSites(ids, () => this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
        SELECT dash_project_status(NULL::date, NULL::int, NULL::uuid, 'site'::text, NULL::uuid, ${excl}::boolean) AS r`));
      const ps = ((out[0]?.r ?? {}) as Json).ps as Json | undefined;
      card = ((ps ?? {}).card ?? {}) as Json;
      const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
      psRows = (Array.isArray((ps ?? {}).rows) ? ((ps ?? {}).rows as Json[]) : []).map((x) => ({
        key: String(x.key ?? ''), progress_pct: num(x.progress_pct),
        planned_pct: num(x.planned_pct), spi: num(x.spi),
      }));
    }
    const byCode = new Map(psRows.map((x) => [x.key, x]));
    const load = ids.length ? await this.db.tx.$queryRaw<{
      site_id: string; open_tasks: number; overdue_tasks: number; start_date: string | null; end_date: string | null;
    }[]>(Prisma.sql`
      SELECT site_id::text AS site_id,
        count(*) FILTER (WHERE state IN ('locked', 'open', 'entry', 'in_review', 'in_approval', 'suspended'))::int AS open_tasks,
        count(*) FILTER (WHERE state IN ('open', 'entry', 'in_review', 'in_approval') AND due_date < cal_today())::int AS overdue_tasks,
        min(planned_start)::text AS start_date, max(due_date)::text AS end_date
      FROM task_instances WHERE site_id = ANY(${ids}::uuid[]) GROUP BY site_id`) : [];
    const bySite = new Map(load.map((x) => [x.site_id, x]));
    const thresholds = await this.ragThresholds();
    const rows: PortfolioSiteRowDto[] = members.map((m) => {
      const ps = byCode.get(m.code);
      const w = bySite.get(m.id);
      return {
        site: { id: m.id, code: m.code, name: m.name, region_id: m.region_id },
        status: m.status, phase: m.phase,
        progress_pct: ps?.progress_pct ?? null, planned_pct: ps?.planned_pct ?? null, spi: ps?.spi ?? null,
        rag: ragOf(ps?.spi ?? null, thresholds),
        priority: m.priority,
        owner: ref(m.row_owner, m.row_owner_name, m.row_owner_emp) ?? head.owner,
        start_date: w?.start_date ?? null, end_date: w?.end_date ?? null,
        open_tasks: w?.open_tasks ?? 0, overdue_tasks: w?.overdue_tasks ?? 0,
      };
    });
    const spi = card.spi === null || card.spi === undefined ? null : Number(card.spi);
    const updates = await this.db.tx.$queryRaw<{
      id: string; week_start: string; health: string; summary: string; created_at: Date;
      aid: string | null; aname: string | null; aemp: string | null;
    }[]>`
      SELECT u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp,
        p.id::text AS id, p.week_start::text AS week_start, p.health, p.summary, p.created_at
      FROM portfolio_status_updates p LEFT JOIN users u ON u.id = p.author_id
      WHERE p.portfolio_id = ${id}::uuid ORDER BY p.week_start DESC, p.created_at DESC LIMIT 10`;
    return {
      ...head,
      progress_pct: card.progress_pct === null || card.progress_pct === undefined ? null : Number(card.progress_pct),
      planned_pct: card.planned_pct === null || card.planned_pct === undefined ? null : Number(card.planned_pct),
      spi, rag: ragOf(spi, thresholds), rows,
      status_updates: updates.map((x) => ({ id: x.id, week_start: x.week_start, health: x.health, summary: x.summary, author: ref(x.aid, x.aname, x.aemp), created_at: x.created_at.toISOString() })),
    };
  }

  /** POST /portfolios */
  async create(auth: AuthContext, raw: unknown): Promise<PortfolioDetailDto> {
    await this.access.requireAdmin('dashboard', 'edit');
    const b = parse(createSchema, raw);
    const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT portfolio_create(${b.name}::text, ${b.description ?? null}::text, ${b.owner_id}::uuid)::text AS id`);
    return this.get(auth, r[0]!.id);
  }

  /** PATCH /portfolios/{id} (If-Match carries the version last read). */
  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<PortfolioDetailDto> {
    await this.access.requireAdmin('dashboard', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(updateSchema, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT portfolio_update(${id}::uuid, ${b.name}::text, ${b.description ?? null}::text, ${b.owner_id}::uuid, ${version}::int)`);
    return this.get(auth, id);
  }

  /** DELETE /portfolios/{id} */
  async remove(auth: AuthContext, id: string): Promise<void> {
    await this.access.requireAdmin('dashboard', 'edit');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT portfolio_delete(${id}::uuid)`;
  }

  /** POST /portfolios/{id}/sites */
  async addSite(auth: AuthContext, id: string, raw: unknown): Promise<PortfolioDetailDto> {
    await this.access.requireAdmin('dashboard', 'edit');
    const b = parse(siteSchema, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT portfolio_add_site(${id}::uuid, ${b.site_id}::uuid, ${b.priority ?? null}::text, ${b.owner_id ?? null}::uuid)`);
    return this.get(auth, id);
  }

  /** PATCH /portfolios/{id}/sites/{siteId} */
  async setSite(auth: AuthContext, id: string, siteId: string, raw: unknown): Promise<PortfolioDetailDto> {
    await this.access.requireAdmin('dashboard', 'edit');
    const b = parse(setSiteSchema, raw);
    if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(siteId).success) throw problems.notFound();
    // A field the caller does not send keeps its value: the door writes NULL as "no row owner", so the current owner is passed through.
    const cur = await this.db.tx.$queryRaw<{ owner_id: string | null; priority: string }[]>`
      SELECT owner_id::text AS owner_id, priority FROM portfolio_sites WHERE portfolio_id = ${id}::uuid AND site_id = ${siteId}::uuid`;
    if (!cur[0]) throw problems.notFound();
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT portfolio_set_site(${id}::uuid, ${siteId}::uuid, ${b.priority ?? cur[0].priority}::text, ${(b.owner_id === undefined ? cur[0].owner_id : b.owner_id) ?? null}::uuid)`);
    return this.get(auth, id);
  }

  /** DELETE /portfolios/{id}/sites/{siteId} */
  async removeSite(auth: AuthContext, id: string, siteId: string): Promise<void> {
    await this.access.requireAdmin('dashboard', 'edit');
    if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(siteId).success) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT portfolio_remove_site(${id}::uuid, ${siteId}::uuid)`;
  }

  /** POST /portfolios/{id}/status-updates */
  async postStatus(auth: AuthContext, id: string, raw: unknown): Promise<PortfolioDetailDto> {
    await this.access.requireAdmin('dashboard', 'edit');
    const b = parse(statusSchema, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT portfolio_post_status(${id}::uuid, ${b.health}::text, ${b.summary}::text)`);
    return this.get(auth, id);
  }
}
