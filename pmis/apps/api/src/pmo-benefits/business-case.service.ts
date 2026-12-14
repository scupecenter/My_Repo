import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  businessCaseEconomics, leakageByCause, pirState, sustainabilityEthicsVerdict,
  type BusinessCaseOption, type BenefitLine, type EthicsReview, type SustainabilityMetric,
} from './business-case.rules';

const reason = z.string().trim().min(3).max(1000);
const money = z.number().min(0).max(1_000_000_000_000);
const cashFlow = z.object({
  year_offset: z.number().min(0).max(30), cost: money, benefit: money,
}).strict();
const option = z.object({
  key: z.string().trim().min(1).max(60),
  is_do_nothing: z.boolean(),
  cost: money, benefit: money,
  cash_flows: z.array(cashFlow).max(31).optional(),
}).strict();
const benefitLine = z.object({
  key: z.string().trim().min(1).max(120),
  planned: z.number().min(-1_000_000_000_000).max(1_000_000_000_000),
  realised: z.number().min(-1_000_000_000_000).max(1_000_000_000_000),
  cause: z.enum(['delay', 'scope_cut', 'adoption', 'measurement', 'other']).nullable(),
}).strict();
const sustainabilityMetric = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.number().min(-1_000_000_000_000).max(1_000_000_000_000).nullable(),
  unit: z.string().trim().max(40),
  source: z.string().trim().max(500),
  decision: z.string().trim().max(500),
  baseline: z.number().nullable().optional(),
  target: z.number().nullable().optional(),
}).strict();
const ethicsReview = z.object({
  status: z.enum(['not_started', 'in_review', 'cleared', 'blocked']),
  reviewer_id: uuidSchema.nullable(),
  conflicts_declared: z.boolean(),
  decision: z.string().trim().max(1000),
}).strict();
const saveSchema = z.object({
  reason,
  project_id: uuidSchema.nullable().optional(),
  portfolio_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/).nullable().optional(),
  title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(),
  options: z.array(option).max(12),
  recommended_key: z.string().trim().max(60).nullable().optional(),
  risks: z.array(z.string().trim().min(1).max(500)).max(50),
  rationale: z.string().trim().max(4000),
  benefit_lines: z.array(benefitLine).max(100).optional(),
  sustainability_metrics: z.array(sustainabilityMetric).max(50).optional(),
  ethics_review: ethicsReview.nullable().optional(),
  go_live_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict();
const decideSchema = z.object({
  reason,
  action: z.enum(['submit', 'approve', 'reject', 'pir_close']),
  go_live_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  pir_closed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  pir_lessons: z.string().trim().max(4000).nullable().optional(),
  pir_verdict: z.enum(['realised', 'partially_realised', 'not_realised']).nullable().optional(),
}).strict();
/** Settings are never taken from a case request: the stored pmo.business_case
 * setting decides, saved only through the guarded settings door. */
const settingsSchema = z.object({
  reason, enabled: z.boolean(),
  pir_due_days_after_go_live: z.number().int().min(1).max(1095),
  leakage_warn_pct: z.number().min(0).max(100),
  require_options: z.boolean(), require_do_nothing_option: z.boolean(),
  discount_rate_pct: z.number().min(0).max(100),
  hurdle_rate_pct: z.number().min(0).max(100),
  cost_of_delay_months: z.number().int().min(0).max(60),
  require_economics_clear_hurdle: z.boolean(),
  require_sustainability: z.boolean().optional(),
  require_ethics_review: z.boolean().optional(),
}).strict();

type Json = Record<string, unknown>;

/**
 * Unified business case per investment, value economics, benefits leakage
 * and post-implementation review (P1 points 15 + 24, migration 11624) over
 * the benefits register this carrier owns. The database doors decide
 * completeness, transitions, the approver-never-creator rule and audit;
 * economics/leakage/PIR verdicts come from the one rules module judged with
 * the stored settings only. Off by default.
 */
@Injectable()
export class PmoBusinessCaseService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one<T>(q: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(q);
    return r[0]!.j;
  }

  private async requireRead(auth: AuthContext): Promise<void> {
    if (await this.access.hasGrant(auth, 'admin.settings', 'view')) return;
    await this.access.requireModuleView(auth, 'benefits_realization');
  }

  /** Economics, leakage and PIR verdicts attached to one stored case. */
  private enrich(row: Json): Json {
    const settings = (row.settings ?? {}) as Json;
    const cfg = {
      discount_rate_pct: Number(settings.discount_rate_pct ?? 8),
      hurdle_rate_pct: Number(settings.hurdle_rate_pct ?? 10),
      cost_of_delay_months: Number(settings.cost_of_delay_months ?? 6),
    };
    const options = (row.options ?? []) as BusinessCaseOption[];
    const economics = businessCaseEconomics(
      { options, recommended_key: (row.recommended_key as string | null) ?? null, risks: [], rationale: '' }, cfg);
    const leakage = leakageByCause(
      (row.benefit_lines ?? []) as BenefitLine[], Number(settings.leakage_warn_pct ?? 20));
    const pir = pirState({
      go_live_date: (row.go_live_date as string | null) ?? null,
      today: new Date().toISOString().slice(0, 10),
      closed_at: (row.pir_closed_at as string | null) ?? null,
      lessons: (row.pir_lessons as string | null) ?? null,
      benefits_verdict: (row.pir_verdict as 'realised' | 'partially_realised' | 'not_realised' | null) ?? null,
      due_days: Number(settings.pir_due_days_after_go_live ?? 90),
    });
    const sustainability = sustainabilityEthicsVerdict(
      (row.sustainability_metrics ?? []) as SustainabilityMetric[],
      (row.ethics_review ?? null) as EthicsReview | null,
      { require_sustainability: settings.require_sustainability === true,
        require_ethics_review: settings.require_ethics_review === true });
    return { ...row, economics, leakage, pir, sustainability };
  }

  /** GET /settings/pmo-business-case */
  async settings(auth: AuthContext): Promise<Json & { version: number }> {
    await this.requireRead(auth);
    return this.one(Prisma.sql`SELECT pmo_business_case_settings_json() AS j`);
  }

  /** PUT /settings/pmo-business-case (System Admin, step-up, reason, If-Match, audited). */
  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json & { version: number }> {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, ...body } = parse(settingsSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    return this.one(Prisma.sql`SELECT admin_set_pmo_business_case_settings(${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }

  /** GET /pmo-business-cases?status=&limit= */
  async list(auth: AuthContext, q: Record<string, unknown>): Promise<Json> {
    await this.requireRead(auth);
    const status = oneParam(q, 'status');
    const limit = oneParam(q, 'limit');
    const r = await this.one<Json>(Prisma.sql`SELECT pmo_business_cases_list(${status ?? null}::text, ${limit ? Number(limit) : 100}::int) AS j`);
    const settings = r.settings as Json;
    return { ...r, items: ((r.items ?? []) as Json[]).map((i) => this.enrich({ ...i, settings })) };
  }

  /** GET /pmo-business-cases/{id} */
  async get(auth: AuthContext, rawId: string): Promise<Json> {
    await this.requireRead(auth);
    const id = parse(uuidSchema, rawId);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_get(${id}::uuid) AS j`));
  }

  /** GET /pmo-business-cases/leakage-register — real register target vs realized per portfolio. */
  async leakageRegister(auth: AuthContext): Promise<Json> {
    await this.requireRead(auth);
    const r = await this.one<Json>(Prisma.sql`SELECT pmo_benefits_leakage_register() AS j`);
    const warn = Number(r.leakage_warn_pct ?? 20);
    const portfolios = ((r.portfolios ?? []) as Json[]).map((p) => {
      const planned = Number(p.total_planned ?? 0);
      const realised = Number(p.total_realised ?? 0);
      const leakage = Math.max(0, Math.round((planned - realised) * 100) / 100);
      const pct = planned > 0 ? Math.round((10000 * leakage) / planned) / 100 : null;
      return { ...p, leakage, leakage_pct: pct, warning: pct !== null && pct >= warn };
    });
    return { ...r, portfolios };
  }

  /** POST /pmo-business-cases (admin, step-up): create a draft. */
  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, ...body } = parse(saveSchema, raw);
    await this.stepUp.require(auth);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_save(NULL::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, NULL::int) AS j`));
  }

  /** PUT /pmo-business-cases/{id} (admin, step-up, If-Match): edit a draft/rejected case. */
  async update(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const { reason: why, ...body } = parse(saveSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_save(${id}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`));
  }

  /** POST /pmo-business-cases/{id}/decide (admin, step-up, If-Match):
   * submit, approve (never the creator; hurdle gate when settings require
   * it), reject, or close the PIR with lessons and a benefits verdict. */
  async decide(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const { reason: why, action, ...body } = parse(decideSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    if (action === 'approve') {
      const cur = await this.get(auth, id);
      const sust = cur.sustainability as { errors: string[]; approvable: boolean };
      if (!sust.approvable) {
        throw problems.validation([{ path: '/sustainability_metrics', code: 'sustainability_ethics_gate',
          message: `Sustainability/ethics gate: ${sust.errors.join(', ')}.` }]);
      }
      const settings = (cur.settings ?? {}) as Json;
      if (settings.require_economics_clear_hurdle === true) {
        const economics = cur.economics as { options: { key: string; clears_hurdle: boolean }[] };
        const rec = economics.options.find((o) => o.key === cur.recommended_key);
        if (!rec?.clears_hurdle) {
          throw problems.validation([{ path: '/recommended_key', code: 'hurdle_not_cleared',
            message: 'The recommended option does not clear the stored hurdle rate.' }]);
        }
      }
    }
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_decide(${id}::uuid, ${action}::text, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`));
  }
}
