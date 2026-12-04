import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';
import { DashboardExtrasService } from '../dashboard/dashboard-extras.service';
import { DashboardAlertsStripService } from '../dashboard/dashboard-alerts-strip.service';
import { SavedViewsService } from '../views/saved-views.service';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { SearchService } from '../search/search.service';
import { SyslogService } from '../auth/syslog.service';
import { resolveAsk, type AskIntent } from './ask-intents';
import { callModel, modelPayload, type GeneratedQuery } from './ask-model';

type Json = Record<string, unknown>;
type Query = Record<string, unknown>;

const askSchema = z
  .object({
    question: z.string().trim().min(2).max(500),
    confirmed: z.object({ screen: z.enum(['sites']), filter: z.object({ op: z.enum(['and', 'or']), items: z.array(z.unknown()).min(1).max(10) }).strict(), note: z.string().max(300).optional() }).strict().optional(),
  })
  .strict();
const saveSchema = z
  .object({
    enabled: z.boolean().optional(),
    tier: z.enum(['deterministic', 'local_model']).optional(),
    audit_all: z.boolean().optional(),
    confirm_query: z.boolean().optional(),
    model_endpoint: z.string().max(500).nullable().optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();

interface KpiLine { code: string; unit: string; direction: string; value: number | null; colour: string }
interface ViewLine { id: string; name: string; screen_key: string }
interface GroupLine { type: string; total: number; items: { title: string; subtitle: string | null; href: string }[] }

/**
 * N-140 "Ask" stage A (migration 3210, contract 0.15.3210): the deterministic, read-only query assistant. A question is
 * resolved onto one existing engine (KPI catalogue, saved views, global search, report links) and the answer is computed
 * as the asking user - row security and region scope apply literally. Every question with its resolved engine and the
 * result counts is written to the system log while `audit_all` is on. Ask has no write door at all.
 */
@Injectable()
export class AskService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly extras: DashboardExtrasService,
    private readonly alertsStrip: DashboardAlertsStripService,
    private readonly views: SavedViewsService,
    private readonly filters: FilterCatalogService,
    private readonly search: SearchService,
    private readonly syslog: SyslogService,
  ) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/precondition_failed/.test(msg)) throw new ProblemException(412, 'precondition_failed', { detail: 'The Ask settings changed since you read them. Reload and try again.' });
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** The public feature flags any signed-in user may read (the tab gate). */
  async features(_auth: AuthContext): Promise<{ enabled: boolean; tier: string; confirm_query: boolean }> {
    const f = await this.run<Json>(Prisma.sql`SELECT ask_features() AS r`);
    return { enabled: f.enabled === true, tier: String(f.tier ?? 'deterministic'), confirm_query: f.confirm_query !== false };
  }

  state(_auth: AuthContext): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT ask_features_state() AS r`);
  }

  save(_auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    const b = parse(saveSchema, raw);
    const { reason, ...value } = b;
    return this.run<Json>(Prisma.sql`SELECT admin_set_ask_features(${JSON.stringify(value)}::jsonb, ${reason}::text, ${version}::integer) AS r`);
  }

  private async open(): Promise<Json> {
    const f = await this.run<Json>(Prisma.sql`SELECT ask_features() AS r`);
    if (f.enabled !== true) throw new ProblemException(403, 'action_forbidden', { detail: 'Ask is off. An administrator can turn it on in Settings > Ask.' });
    return f;
  }

  async ask(auth: AuthContext, raw: unknown): Promise<Json> {
    const f = await this.open();
    const { question, confirmed } = parse(askSchema, raw);
    const intent = resolveAsk(question);
    // 3220: with the local-model tier on, an unrecognised question (and any `confirmed` echo) takes the model path.
    if (f.tier === 'local_model' && (confirmed !== undefined || intent.engine === 'none')) {
      return this.askModel(auth, f as Json & { tier: 'local_model' }, question, confirmed);
    }
    const out = await this.execute(auth, intent);
    const counts = {
      kpis: (out.kpis as unknown[] | undefined)?.length ?? 0,
      views: (out.views as unknown[] | undefined)?.length ?? 0,
      groups: (out.groups as unknown[] | undefined)?.length ?? 0,
      checks: (out.checks as unknown[] | undefined)?.length ?? 0,
      count: (out.count as { total?: number } | undefined)?.total ?? null,
    };
    if (f.audit_all !== false) {
      await this.syslog.write('info', 'ask_query', { engine: intent.engine, params: this.paramsOf(intent), question, ...counts }, auth.user.id);
    }
    return { engine: intent.engine, resolved: { engine: intent.engine, ...this.paramsOf(intent) }, confirm_query: f.confirm_query !== false, ...out };
  }

  private paramsOf(intent: AskIntent): Json {
    if (intent.engine === 'view') return { name: intent.name };
    if (intent.engine === 'search') return { term: intent.term };
    if (intent.engine === 'report') return { term: intent.term };
    if (intent.engine === 'count') return { screen: intent.screen, conditions: intent.conditions as unknown as Json[] };
    return {};
  }

  /** Stage B: the model path. `confirmed` echoes the generated query the caller approved and executes without a call. */
  private async askModel(auth: AuthContext, f: Json & { tier: 'local_model' }, question: string, confirmed: GeneratedQuery | undefined): Promise<Json> {
    let gen: GeneratedQuery;
    if (confirmed) {
      gen = confirmed;
    } else {
      const cfg = await this.run<Json>(Prisma.sql`SELECT ask_model_config() AS r`);
      const endpoint = typeof cfg.endpoint === 'string' ? cfg.endpoint : null;
      if (!endpoint) throw new ProblemException(503, 'ask_model_unavailable', { detail: 'The local model endpoint is not configured.' });
      const desc = (await this.filters.describe('sites')) as { items: { key: string; type: string; label_en: string }[] };
      const fields = desc.items.filter((x) => !/^[fc]:/.test(x.key)).map((x) => ({ key: x.key, type: x.type, label_en: x.label_en }));
      let reply;
      try {
        reply = await callModel(endpoint, modelPayload(question, fields));
      } catch {
        throw new ProblemException(503, 'ask_model_unavailable', { detail: 'The local model endpoint did not answer. Try again, or ask a simpler question.' });
      }
      if (reply.kind === 'none') {
        return { engine: 'none', resolved: { engine: 'model' }, confirm_query: f.confirm_query !== false, hints: ['no_reliable_answer'] };
      }
      gen = reply.query;
      if (f.confirm_query !== false) {
        await this.filters.validate(gen.screen, gen.filter); // a query that fails validation is never offered
        await this.syslog.write('info', 'ask_model_query', { phase: 'generated', question, generated: gen as unknown as Json }, auth.user.id);
        return {
          engine: 'model',
          resolved: { engine: 'model', screen: gen.screen, note: gen.note ?? null },
          confirm_query: true,
          pending: true,
          generated: { screen: gen.screen, filter: gen.filter, note: gen.note ?? null },
        };
      }
    }
    await this.filters.validate(gen.screen, gen.filter);
    const out = await this.countSites(auth, gen.screen, JSON.stringify(gen.filter));
    await this.syslog.write('info', 'ask_model_query', { phase: 'executed', question, generated: gen as unknown as Json, total: (out.count as { total: number }).total }, auth.user.id);
    return { engine: 'model', resolved: { engine: 'model', screen: gen.screen, note: gen.note ?? null }, confirm_query: f.confirm_query !== false, ...out };
  }

  /** The Sites count for a filter tree (JSON text or null), evaluated as the caller: shared by the deterministic count and the model path. */
  private async countSites(_auth: AuthContext, screen: 'sites', filter: string | null): Promise<Json> {
    await this.access.requireRegions('sites', 'view');
    const { where, joins } = await this.filters.compile('sites', filter ? { filter } : {});
    const regs = await this.access.regions('sites', 'view');
    const scope = regs === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regs}::int[])`;
    const cond = where ?? Prisma.sql`true`;
    const rows = await this.db.tx.$queryRaw<{ total: number; id: string; code: string; name: string }[]>(Prisma.sql`
      SELECT count(*) OVER ()::int AS total, s.id::text AS id, s.site_code AS code, s.name AS name
      FROM sites s ${joins} WHERE s.is_active ${scope} AND ${cond}
      ORDER BY s.site_code LIMIT 6`);
    const total = rows[0]?.total ?? 0;
    const sample = rows.slice(0, 5).map((r) => ({ title: `${r.code} - ${r.name}`, href: `/sites/${r.id}` }));
    return { count: { screen, total, sample }, links: [{ key: 'sites', href: '/sites' }] };
  }

  /** The deterministic on-demand checks: the dashboard alerts strip already computes them for the caller's scope; Ask only re-shapes the result. */
  private async checkFlags(): Promise<Json> {
    const s = await this.alertsStrip.strip();
    const checks: Json[] = [];
    for (const e of s.expiries)
      checks.push({ kind: 'expiry', register_key: e.register_key, name_en: e.name_en, name_ar: e.name_ar, expired: e.expired, soon: e.soon, lead_days: e.lead_days, href: `/registers/${e.register_key}` });
    if (s.failed_jobs && s.failed_jobs.count > 0)
      checks.push({ kind: 'failed_jobs', count: s.failed_jobs.count, names: s.failed_jobs.names, href: '/admin/logs/job-runs' });
    if (s.link_health && s.link_health.orphan_rows > 0)
      checks.push({ kind: 'link_health', count: s.link_health.orphan_rows, href: '/admin/logs/integrity' });
    if (s.team_certs && (s.team_certs.expired > 0 || s.team_certs.soon > 0))
      checks.push({ kind: 'team_certs', expired: s.team_certs.expired, soon: s.team_certs.soon, lead_days: s.team_certs.lead_days, href: '/companies' });
    return checks.length ? { checks } : { checks: [], hints: ['checks_clear'] };
  }

  private async execute(auth: AuthContext, intent: AskIntent): Promise<Json> {
    if (intent.engine === 'count') {
      // Status and counts (the plan's item 1): the phrasing becomes a filter tree of the Sites list, compiled by the
      // existing catalogue machinery (whitelist fields, bound values) and evaluated for the caller, as dash_sites does:
      // the tree only narrows the caller's own scoped list. The Site Register right is needed, as for the list itself.
      const tree = intent.conditions.length ? { op: 'and', items: intent.conditions } : null;
      return this.countSites(auth, intent.screen, tree ? JSON.stringify(tree) : null);
    }
    if (intent.engine === 'check') return this.checkFlags();
    if (intent.engine === 'digest') {
      // 0.15.3230 (stage C): the scheduled alert-rules results of the last 7 days, the caller's own notifications only,
      // plus the current flags from the anomaly engine's own output. Fixed phrasing renders the rows; never a model.
      const digest = await this.run<Json>(Prisma.sql`SELECT ask_alert_digest(7) AS r`);
      const flags = await this.checkFlags();
      return { digest, ...flags };
    }
    if (intent.engine === 'kpi') {
      const d = (await this.extras.get(auth, {} as Query)) as { kpis?: KpiLine[] };
      const kpis = (d.kpis ?? []).map((k) => ({ code: k.code, unit: k.unit, value: k.value, colour: k.colour }));
      return { kpis, links: [{ key: 'dashboard', href: '/dashboard' }] };
    }
    if (intent.engine === 'view') {
      const list = await this.views.list(auth, {} as Query);
      const needle = intent.name.toLowerCase();
      const views: ViewLine[] = (list.items as unknown as (ViewLine & { name?: string })[])
        .filter((v) => String(v.name ?? '').toLowerCase().includes(needle))
        .slice(0, 5)
        .map((v) => ({ id: v.id, name: String(v.name ?? ''), screen_key: v.screen_key }));
      return { views };
    }
    if (intent.engine === 'search') {
      const r = await this.search.search(auth, { q: intent.term } as Query);
      const groups: GroupLine[] = r.groups.map((g) => ({ type: String(g.type), total: g.total, items: g.items.slice(0, 3).map((h) => ({ title: h.title, subtitle: h.subtitle, href: h.href })) }));
      return { groups };
    }
    if (intent.engine === 'report') {
      if (intent.term) {
        const r = await this.search.search(auth, { q: intent.term } as Query);
        const site = r.groups.find((g) => String(g.type) === 'site')?.items[0];
        if (site) return { report: { term: intent.term, href: site.href, matched: site.title } };
      }
      return { report: { term: intent.term, href: '/templates', matched: null } };
    }
    return { hints: ['kpi', 'count', 'check', 'view', 'search', 'report', 'digest'] };
  }
}
