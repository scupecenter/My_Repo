import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DashboardExtrasService } from '../dashboard/dashboard-extras.service';
import { SavedViewsService } from '../views/saved-views.service';
import { SearchService } from '../search/search.service';
import { SyslogService } from '../auth/syslog.service';
import { resolveAsk, type AskIntent } from './ask-intents';

type Json = Record<string, unknown>;
type Query = Record<string, unknown>;

const askSchema = z.object({ question: z.string().trim().min(2).max(500) }).strict();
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
    private readonly extras: DashboardExtrasService,
    private readonly views: SavedViewsService,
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
    const { question } = parse(askSchema, raw);
    const intent = resolveAsk(question);
    const out = await this.execute(auth, intent);
    const counts = { kpis: (out.kpis as unknown[] | undefined)?.length ?? 0, views: (out.views as unknown[] | undefined)?.length ?? 0, groups: (out.groups as unknown[] | undefined)?.length ?? 0 };
    if (f.audit_all !== false) {
      await this.syslog.write('info', 'ask_query', { engine: intent.engine, params: this.paramsOf(intent), question, ...counts }, auth.user.id);
    }
    return { engine: intent.engine, resolved: { engine: intent.engine, ...this.paramsOf(intent) }, confirm_query: f.confirm_query !== false, ...out };
  }

  private paramsOf(intent: AskIntent): Json {
    if (intent.engine === 'view') return { name: intent.name };
    if (intent.engine === 'search') return { term: intent.term };
    if (intent.engine === 'report') return { term: intent.term };
    return {};
  }

  private async execute(auth: AuthContext, intent: AskIntent): Promise<Json> {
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
    return { hints: ['kpi', 'view', 'search', 'report'] };
  }
}
