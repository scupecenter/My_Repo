import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const areaCfg = z.object({ enabled: z.boolean() }).passthrough();
const configBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  config: z.object({
    approval_quorum: areaCfg.extend({ require_reason: z.boolean().optional() }),
    vendor_sla: areaCfg.extend({
      auto_deductions: z.boolean().optional(),
      external_notify: z.boolean().optional(),
      scorecard_period: z.enum(['monthly', 'quarterly']).optional(),
    }),
    document_review: areaCfg.extend({
      min_reviewers: z.number().int().min(1).max(20).optional(),
      external_notify: z.boolean().optional(),
    }),
    incident_investigation: areaCfg.extend({
      require_capa_verification: z.boolean().optional(),
      external_notify: z.boolean().optional(),
    }),
  }).strict(),
}).strict();
const policyBody = z.object({
  id: uuid.optional(), area: z.string().trim().min(1).max(80),
  register_key: z.string().trim().max(80).nullable().optional(),
  branch_key: z.string().trim().min(1).max(80).optional(),
  parallel_group: z.string().trim().max(80).nullable().optional(),
  name_en: z.string().trim().min(1).max(160), name_ar: z.string().trim().min(1).max(160),
  quorum_n: z.number().int().min(1).max(100), quorum_m: z.number().int().min(1).max(100),
  reject_n: z.number().int().min(1).max(100).optional(),
  value_field: z.string().trim().max(80).nullable().optional(),
  value_min: z.number().nullable().optional(), value_max: z.number().nullable().optional(),
  currency: z.string().trim().max(12).nullable().optional(),
  eligible_user_ids: z.array(uuid).min(1).max(100),
  is_active: z.boolean().optional(), reason: z.string().trim().max(1000).optional(),
}).strict().refine((b) => b.quorum_m >= b.quorum_n, 'quorum_m must be at least quorum_n');
const evaluateBody = z.object({
  area: z.string().trim().min(1).max(80), register_key: z.string().trim().max(80).nullable().optional(),
  subject_type: z.string().trim().min(1).max(80), subject_id: z.string().trim().min(1).max(200),
  round: z.number().int().min(1).max(1000).optional(), value_amount: z.number().nullable().optional(),
}).strict();
const voteBody = evaluateBody.omit({ area: true, register_key: true }).extend({
  policy_id: uuid, decision: z.enum(['approve', 'reject', 'abstain']),
  note: z.string().trim().max(2000).optional(),
}).strict();
const ruleBody = z.object({
  id: uuid.optional(), party_id: uuid.nullable().optional(),
  metric: z.string().trim().min(1).max(80),
  name_en: z.string().trim().min(1).max(160), name_ar: z.string().trim().min(1).max(160),
  target_value: z.number().optional(), penalty_per_unit: z.number().min(0).optional(),
  cap_amount: z.number().min(0).nullable().optional(), currency: z.string().trim().max(12).optional(),
  period_type: z.enum(['monthly', 'quarterly']).optional(), is_active: z.boolean().optional(),
  reason: z.string().trim().max(1000).optional(),
}).strict();
const assessBody = z.object({
  party_id: uuid, rule_id: uuid.optional(), period_start: date, period_end: date,
  measured: z.record(z.string(), z.number()).optional(),
  source_ref: z.string().trim().max(300).optional(), reason: z.string().trim().max(1000).optional(),
}).strict();
const scorecardBody = z.object({
  party_id: uuid, period_start: date, period_end: date,
  period_type: z.enum(['monthly', 'quarterly']).optional(),
  currency: z.string().trim().max(12).optional(), reason: z.string().trim().max(1000).optional(),
}).strict();
const compareBody = z.object({
  file_id: uuid, compare_file_id: uuid, reason: z.string().trim().max(1000).optional(),
}).strict();
const stampBody = z.object({
  file_id: uuid, review_id: uuid.nullable().optional(),
  stamp_type: z.enum(['reviewed', 'approved', 'rejected', 'commented']),
  note: z.string().trim().max(2000).optional(),
  position: z.record(z.string(), z.unknown()).optional(),
  round: z.number().int().min(1).max(1000).optional(),
}).strict();
const investigationBody = z.object({
  incident_entity_id: uuid,
  method: z.enum(['five_whys', 'fishbone', 'fault_tree', 'timeline']).optional(),
  status: z.enum(['open', 'investigating', 'capa_pending', 'ready_to_close']).optional(),
  lead_id: uuid.nullable().optional(),
  root_cause_category: z.string().trim().max(120).nullable().optional(),
  root_cause: z.string().trim().max(4000).nullable().optional(),
  contributing_factors: z.array(z.unknown()).max(100).optional(),
  timeline: z.array(z.unknown()).max(500).optional(),
  due_date: date.nullable().optional(), reason: z.string().trim().max(1000).optional(),
}).strict();
const capaBody = z.object({
  id: uuid.optional(), investigation_id: uuid, kind: z.enum(['corrective', 'preventive']),
  action_en: z.string().trim().min(1).max(2000), action_ar: z.string().trim().max(2000).nullable().optional(),
  owner_id: uuid.nullable().optional(), due_date: date.nullable().optional(),
  status: z.enum(['open', 'in_progress', 'done', 'verified', 'cancelled']).optional(),
  effectiveness_check: z.string().trim().max(2000).nullable().optional(),
  reason: z.string().trim().max(1000).optional(),
}).strict();
const closeBody = z.object({
  investigation_id: uuid, reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * GAP2-06..09 (migration 9120): approval quorum/parallel/value-conditional,
 * vendor SLA penalties and periodic scorecards, document version
 * compare/redlining with multi-reviewer stamps, incident investigation with
 * RCA/CAPA closure and safety indicators. Every area is off by default in
 * the advanced_ops setting; external notification switches default off and
 * nothing here sends anything outside the system. All rules, permissions
 * and audit live in the SQL doors; this service only validates shape.
 */
@Injectable()
export class AdvancedOpsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async call(sql: Prisma.Sql): Promise<unknown> {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return r[0]?.j;
  }

  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'approvals');
    return this.call(Prisma.sql`SELECT advanced_ops_settings_json() AS j`);
  }

  async putSettings(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(configBody, raw);
    return this.call(Prisma.sql`SELECT admin_set_advanced_ops(
      ${JSON.stringify(b.config)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
  }

  savePolicy(raw: unknown) {
    const b = parse(policyBody, raw);
    return this.call(Prisma.sql`SELECT approval_quorum_policy_save(${JSON.stringify(b)}::jsonb) AS j`);
  }

  evaluate(raw: unknown) {
    const b = parse(evaluateBody, raw);
    return this.call(Prisma.sql`SELECT approval_quorum_evaluate(${JSON.stringify(b)}::jsonb) AS j`);
  }

  vote(raw: unknown) {
    const b = parse(voteBody, raw);
    return this.call(Prisma.sql`SELECT approval_quorum_vote(${JSON.stringify(b)}::jsonb) AS j`);
  }

  saveRule(raw: unknown) {
    const b = parse(ruleBody, raw);
    return this.call(Prisma.sql`SELECT vendor_sla_rule_save(${JSON.stringify(b)}::jsonb) AS j`);
  }

  assess(raw: unknown) {
    const b = parse(assessBody, raw);
    return this.call(Prisma.sql`SELECT vendor_sla_assess(${JSON.stringify(b)}::jsonb) AS j`);
  }

  generateScorecard(raw: unknown) {
    const b = parse(scorecardBody, raw);
    return this.call(Prisma.sql`SELECT vendor_scorecard_generate(${JSON.stringify(b)}::jsonb) AS j`);
  }

  scorecards(party?: string, period?: string) {
    const p = party ? parse(uuid, party) : null;
    const d = period ? parse(date, period) : null;
    return this.call(Prisma.sql`SELECT vendor_scorecards_json(${p}::uuid, ${d}::date) AS j`);
  }

  compare(raw: unknown) {
    const b = parse(compareBody, raw);
    return this.call(Prisma.sql`SELECT document_review_compare(${JSON.stringify(b)}::jsonb) AS j`);
  }

  stamp(raw: unknown) {
    const b = parse(stampBody, raw);
    return this.call(Prisma.sql`SELECT document_review_stamp(${JSON.stringify(b)}::jsonb) AS j`);
  }

  stamps(fileId: string) {
    const id = parse(uuid, fileId);
    return this.call(Prisma.sql`SELECT document_review_stamps_json(${id}::uuid) AS j`);
  }

  saveInvestigation(raw: unknown) {
    const b = parse(investigationBody, raw);
    return this.call(Prisma.sql`SELECT incident_investigation_save(${JSON.stringify(b)}::jsonb) AS j`);
  }

  saveCapa(raw: unknown) {
    const b = parse(capaBody, raw);
    return this.call(Prisma.sql`SELECT incident_capa_save(${JSON.stringify(b)}::jsonb) AS j`);
  }

  closeInvestigation(raw: unknown) {
    const b = parse(closeBody, raw);
    return this.call(Prisma.sql`SELECT incident_investigation_close(${JSON.stringify(b)}::jsonb) AS j`);
  }

  indicators(from?: string, to?: string) {
    const f = from ? parse(date, from) : null;
    const t = to ? parse(date, to) : null;
    return this.call(Prisma.sql`SELECT incident_safety_indicators_json(${f}::date, ${t}::date) AS j`);
  }

  // ---- FEAT-25: environment aspects, waste chain, calculated emissions ----
  private esgBody(raw: unknown): [string, string] {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return [JSON.stringify(payload), String(reason)];
  }
  esgDashboard(period?: string) {
    const [from, to] = (period ?? '').split('..');
    return this.call(Prisma.sql`SELECT esg_dashboard_json(
      ${from || null}::date, ${to || null}::date) AS j`);
  }
  esgSave(kind: string, raw: unknown) {
    const [payload, reason] = this.esgBody(raw);
    const fn = { aspects: 'environmental_aspect_save',
      'waste-transfers': 'waste_transfer_save', factors: 'emission_factor_save',
      readings: 'emission_reading_save' }[kind];
    if (!fn) throw new Error('Unknown ESG register.');
    return this.call(Prisma.sql`SELECT ${Prisma.raw(fn)}(
      ${payload}::jsonb, ${reason}::text) AS j`);
  }
  esgCloseTransfer(id: string, raw: unknown) {
    const [payload, reason] = this.esgBody(raw);
    return this.call(Prisma.sql`SELECT waste_transfer_close(
      ${id}::uuid, ${payload}::jsonb, ${reason}::text) AS j`);
  }
  esgCalculate(raw: unknown) {
    const b = parse(z.object({
      period_from: date, period_to: date,
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    return this.call(Prisma.sql`SELECT esg_calculate(
      ${b.period_from}::date, ${b.period_to}::date, ${b.reason}::text) AS j`);
  }
}
