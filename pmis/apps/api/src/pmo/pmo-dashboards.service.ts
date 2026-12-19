import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbCallService } from '../db/db-call.service';
import type { AuthContext } from '../auth/auth.types';

/**
 * PMO dashboard additions (C1-8, migrations 10285-10286): extra templates (program, contracts, finance),
 * cross-filtering (one shared filter across the participating boards) and a default dashboard per role.
 * The three base boards (portfolio, intelligence, project) are the base templates of R1-6/R1-7; the templates
 * here reuse their tiles. A filter only narrows: it never adds rows, and a board the caller cannot open stays hidden.
 */
const keySchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/);
const roleSchema = z.enum(['executive', 'pmo', 'delivery']);
const boardSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/);

const tileSchema = z.object({ key: keySchema, board: z.enum(['portfolio', 'intelligence', 'project']), kind: z.string().trim().min(1).max(40), widget_code: keySchema.optional(), metric_key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/).nullable().optional() }).strict();
const templateSchema = z.object({
  key: keySchema,
  title_en: z.string().trim().min(1).max(80),
  title_ar: z.string().trim().min(1).max(80).optional(),
  base_board: z.enum(['portfolio', 'intelligence', 'project']),
  enabled: z.boolean(),
  scopes: z.array(z.string().trim().min(1).max(120)).max(40),
  tiles: z.array(tileSchema).max(40),
}).strict();

const templatesSchema = z.object({ templates: z.array(templateSchema).max(20), reason: z.string().trim().min(3).max(1000) }).strict();
const defaultsSchema = z.object({
  executive: boardSchema.optional(),
  pmo: boardSchema.optional(),
  delivery: boardSchema.optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const crossFilterSchema = z.object({
  enabled: z.boolean(),
  boards: z.array(boardSchema).max(40),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const prefsSchema = z.object({
  favourite_dashboard: z.string().max(60).optional(),
  pmo_role: roleSchema.optional(),
  last_filter: z.object({}).catchall(z.unknown()).optional(),
}).strict();
const hubTabSchema = z.object({
  enabled: z.boolean(),
  positions: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/)).max(40),
}).strict();
const hubSettingsSchema = z.object({
  settle_warn_days: z.number().int().min(1).max(365),
  tabs: z.object({ finance: hubTabSchema, cars: hubTabSchema, requests: hubTabSchema }).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const filterSchema = z.object({
  project: z.string().trim().min(1).max(120).optional(),
  program: z.string().trim().min(1).max(120).optional(),
  portfolio: z.string().trim().min(1).max(120).optional(),
  from: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/).optional(),
  to: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/).optional(),
}).strict();

@Injectable()
export class PmoDashboardsService {
  constructor(private readonly door: DbCallService) {}

  /**
   * GET /pmo/dashboards/hubs (migration 12413): the one PMO dashboard's hub tabs — Financial Hub, Car
   * Dispatcher Hub and requests — every card a live reading of the funding tables and the two registers.
   */
  async hubs(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_hub_dashboard_json() AS r`);
  }

  /** GET /pmo/dashboards/templates: the program, contracts and finance templates. */
  async templates(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_dashboard_templates_json() AS r`);
  }

  /** PUT /pmo/dashboards/templates: the System Admin sets the templates (reason, If-Match, audited). */
  async setTemplates(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(templatesSchema, raw);
    return this.one(auth, Prisma.sql`SELECT admin_set_pmo_dashboard_templates(${JSON.stringify(b.templates)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
  }

  /** GET /pmo/dashboards/templates/:key/preview: one template with its tiles. */
  async preview(auth: AuthContext, templateKey: string): Promise<Record<string, unknown>> {
    const k = parse(keySchema, templateKey);
    return this.one(auth, Prisma.sql`SELECT pmo_dashboard_preview(${k}::text) AS r`);
  }

  /** GET /pmo/dashboards: the caller's own dashboards created from a template. */
  async list(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_dashboards_json() AS r`);
  }

  /** POST /pmo/dashboards/from-template: create one dashboard from a template (audited). */
  async createFromTemplate(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ template_key: keySchema, key: keySchema, name: z.string().trim().min(1).max(80), scope: z.string().trim().min(1).max(120).optional() }).strict(), raw);
    return this.one(auth, Prisma.sql`SELECT pmo_dashboard_create_from_template(${b.template_key}::text, ${b.key}::text, ${b.name}::text, ${b.scope ?? '*'}::text) AS r`);
  }

  /** GET /pmo/dashboards/:key: one board with the shared cross-filter applied (narrows only). */
  async read(auth: AuthContext, key: string, filter: Record<string, unknown>): Promise<Record<string, unknown>> {
    const k = parse(z.string().trim().min(1).max(60), key);
    const f = parse(filterSchema, filter);
    return this.one(auth, Prisma.sql`SELECT pmo_dashboard_read(${k}::text, ${JSON.stringify(f)}::jsonb) AS r`);
  }

  /** GET /pmo/dashboards/mine: the caller's default dashboard — favourite first, else the role map. */
  async mine(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_my_dashboard() AS r`);
  }

  /** GET /pmo/dashboards/defaults: the role-to-dashboard map. */
  async defaults(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_dashboard_defaults_json() AS r`);
  }

  /** PUT /pmo/dashboards/defaults: the System Admin sets the map (reason, If-Match, audited). */
  async setDefaults(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(defaultsSchema, raw);
    return this.one(auth, Prisma.sql`SELECT admin_set_pmo_dashboard_defaults(${JSON.stringify({ executive: b.executive, pmo: b.pmo, delivery: b.delivery })}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
  }

  /** GET /pmo/dashboards/cross-filter: the boards that take part in the shared filter. */
  async crossFilter(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_cross_filter_boards_json() AS r`);
  }

  /** PUT /pmo/dashboards/cross-filter: the System Admin sets the participating boards (reason, If-Match, audited). */
  async setCrossFilter(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(crossFilterSchema, raw);
    return this.one(auth, Prisma.sql`SELECT admin_set_pmo_cross_filter_boards(${b.boards}::text[], ${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }

  /** GET /pmo/dashboards/prefs: the caller's favourite, PMO role and last filter. */
  async prefs(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_user_prefs_json() AS r`);
  }

  /** PUT /pmo/dashboards/prefs: the caller saves a favourite, a PMO role or the last filter. */
  async savePrefs(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(prefsSchema, raw);
    return this.one(auth, Prisma.sql`SELECT pmo_user_pref_save(${b.favourite_dashboard ?? null}::text, ${b.pmo_role ?? null}::text, ${b.last_filter === undefined ? null : JSON.stringify(b.last_filter)}::jsonb) AS r`);
  }

  /** GET /pmo/dashboards/hubs/settings: per-tab enablement and positions, warning days (12413). */
  async hubSettings(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.one(auth, Prisma.sql`SELECT pmo_hub_dashboard_settings_json() AS r`);
  }

  /** PUT /pmo/dashboards/hubs/settings: the System Admin sets tab visibility by position (reason, If-Match, audited). */
  async setHubSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(hubSettingsSchema, raw);
    return this.one(auth, Prisma.sql`SELECT admin_set_pmo_hub_dashboard_settings(${JSON.stringify({ settle_warn_days: b.settle_warn_days, tabs: b.tabs })}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
  }

  private async one(auth: AuthContext, sql: Prisma.Sql): Promise<Record<string, unknown>> {
    return this.door.call<Record<string, unknown>>(auth, sql);
  }
}
