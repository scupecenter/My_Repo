import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse, reasonSchema, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';

/**
 * OPS-01..OPS-05 automation/integration reliability (migration 99958).
 * The database owns the state and the decisions (journal, conflict
 * policies + review queue, saga ledger, service identities, ownership,
 * dry-run reports); this service shapes the Settings screen calls and is
 * the typed adapter other engines use in-process:
 *   - guardEvent()       OPS-01 envelope check before a connector/trigger emits
 *   - evaluateConflict() OPS-02 per-field strategy for a connector sync
 *   - sagaStart/step/compensation OPS-03 step-state ledger
 *   - authorizeIdentity() OPS-04 scoped service identity, fail closed
 *   - dryRun()           OPS-05 affected records + would-send notifications
 * Carriers that are not merged yet (ERP #4272, Jira #4303, Slack/chat
 * #1812, durable jobs #4282) call these doors from their sync paths;
 * nothing here duplicates their queues, breakers or dead-letter handling.
 */

const reason = reasonSchema;
const code = z.string().regex(/^[a-z][a-z0-9_-]{1,80}$/);
const optUuid = uuidSchema.nullable().optional();

export interface EventEnvelope {
  origin_actor: string;
  actor: string;
  correlation_id?: string;
  source: string;
  event: string;
  subject_key: string;
  hop_depth: number;
  max_hop_depth?: number;
}

const settingsSchema = z.object({
  enabled: z.boolean(),
  echo_guard_enabled: z.boolean(),
  default_max_hop_depth: z.number().int().min(0).max(64),
  max_hop_depth_ceiling: z.number().int().min(0).max(64),
  conflict_default_strategy: z.enum(['pmis_wins', 'external_wins', 'manual_review']),
  conflict_review_sla_hours: z.number().int().min(1).max(8760),
  saga_max_attempts_default: z.number().int().min(1).max(20),
  saga_retry_minutes: z.number().int().min(1).max(1440),
  saga_compensation_alert: z.boolean(),
  ownership_transfer_enabled: z.boolean(),
  dry_run_max_targets: z.number().int().min(1).max(5000),
  dry_run_required_before_activation: z.boolean(),
  dry_run_valid_hours: z.number().int().min(1).max(720),
  reason,
}).strict();

const policySchema = z.object({
  connector_key: code,
  record_type: z.string().trim().min(1).max(120).default('*'),
  field_key: z.string().trim().min(1).max(120).nullable().optional(),
  strategy: z.enum(['pmis_wins', 'external_wins', 'manual_review']),
  enabled: z.boolean().default(true),
  version: z.number().int().min(1).optional(),
  reason,
}).strict();

const identitySchema = z.object({
  code,
  name_en: z.string().trim().min(1).max(200),
  name_ar: z.string().trim().min(1).max(200),
  owner_user_id: optUuid,
  fallback_owner_user_id: optUuid,
  scopes: z.array(z.string().trim().min(1).max(80)).max(20),
  enabled: z.boolean().default(false),
  expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/).nullable().optional(),
  version: z.number().int().min(1).optional(),
  reason,
}).strict();

function uuidParam(id: string, path = '/id'): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw problems.validation([{ path, code: 'invalid', message: 'A uuid is required.' }]);
  }
  return id;
}

@Injectable()
export class AutomationReliabilityService {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
  ) {}

  private async requireView(): Promise<void> {
    const ok = (await this.access.isAdmin('admin.settings', 'view'))
      || (await this.access.isAdmin('admin.settings', 'edit'))
      || (await this.access.isAdmin('admin.integrations', 'view'))
      || (await this.access.isAdmin('admin.integrations', 'edit'));
    if (!ok) throw problems.forbidden('action_forbidden', 'You need view on admin.settings or admin.integrations.');
  }

  private async requireEdit(): Promise<void> {
    const ok = (await this.access.isAdmin('admin.settings', 'edit'))
      || (await this.access.isAdmin('admin.integrations', 'edit'));
    if (!ok) throw problems.forbidden('action_forbidden', 'You need edit on admin.settings or admin.integrations.');
  }

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    // The one SQL door (decision 520 area 4): no raw query in this file.
    return this.dbCall.json<T>(sql);
  }

  /** GET /settings/automation-reliability: settings, counts, journal, policies, review queue, sagas, identities, ownership, dry-runs, catalogues. */
  async get() {
    await this.requireView();
    return this.door(Prisma.sql`SELECT automation_reliability_json() AS j`);
  }

  /** PUT /settings/automation-reliability/settings: complete settings, reason, audited. */
  async setSettings(raw: unknown) {
    await this.requireEdit();
    const b = parse(settingsSchema, raw);
    const { reason: r, ...cfg } = b;
    return this.door(Prisma.sql`
      SELECT admin_save_automation_reliability_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text) AS j`);
  }

  /** OPS-01 adapter: decide one envelope before emitting. Suppression is a result, never a throw. */
  async guardEvent(envelope: EventEnvelope) {
    return this.door<{ decision: string; accepted: boolean; correlation_id: string }>(Prisma.sql`
      SELECT automation_event_guard(${JSON.stringify(envelope)}::jsonb) AS j`);
  }

  /** POST /settings/automation-reliability/event-guard/checks: the same guard from the screen (test an envelope). */
  async guardCheck(raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      origin_actor: z.string().trim().min(1).max(160),
      actor: z.string().trim().min(1).max(160),
      correlation_id: uuidSchema.optional(),
      source: z.string().trim().min(1).max(120),
      event: z.string().trim().min(1).max(120),
      subject_key: z.string().trim().min(1).max(240),
      hop_depth: z.number().int().min(0).max(1000).default(0),
      max_hop_depth: z.number().int().min(0).max(64).optional(),
    }).strict(), raw);
    return this.guardEvent(b);
  }

  /** POST /settings/automation-reliability/conflict-policies (+ PUT .../{id}): one policy row, reason, audited. */
  async savePolicy(raw: unknown, id?: string) {
    await this.requireEdit();
    const b = parse(policySchema, raw);
    const { reason: r, version, ...policy } = b;
    return this.door(Prisma.sql`
      SELECT admin_save_conflict_policy(${JSON.stringify(policy)}::jsonb, ${r}::text,
        ${id ? uuidParam(id) : null}::uuid, ${version ?? null}::int) AS j`);
  }

  async deletePolicy(id: string, raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`
      SELECT admin_delete_conflict_policy(${uuidParam(id)}::uuid, ${b.reason}::text) AS j`);
  }

  /** OPS-02 adapter: resolve one record's differing fields; manual fields queue for review. */
  async evaluateConflict(input: {
    connector_key: string;
    record_type: string;
    record_id: string;
    correlation_id?: string;
    fields: Record<string, { pmis: unknown; external: unknown }>;
  }) {
    return this.door(Prisma.sql`
      SELECT integration_conflict_evaluate(${JSON.stringify(input)}::jsonb) AS j`);
  }

  /** POST /settings/automation-reliability/conflicts: evaluate from the screen / a connector call. */
  async evaluateConflictHttp(raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      connector_key: code,
      record_type: z.string().trim().min(1).max(120),
      record_id: z.string().trim().min(1).max(240),
      correlation_id: uuidSchema.optional(),
      fields: z.record(z.string().min(1).max(120), z.object({
        pmis: z.unknown(), external: z.unknown(),
      }).strict()),
    }).strict(), raw);
    return this.evaluateConflict(b);
  }

  /** POST /settings/automation-reliability/conflict-review/{id}/decisions: decide one queued field. */
  async decideConflict(id: string, raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      choice: z.enum(['pmis', 'external', 'reject']), reason,
    }).strict(), raw);
    return this.door(Prisma.sql`
      SELECT admin_conflict_review_decide(${uuidParam(id)}::uuid,
        ${JSON.stringify({ choice: b.choice })}::jsonb, ${b.reason}::text) AS j`);
  }

  /** OPS-03 adapter + POST /settings/automation-reliability/sagas. */
  async sagaStart(input: {
    code: string;
    correlation_id?: string;
    context?: Record<string, unknown>;
    steps: { step_key: string; compensation_key?: string; max_attempts?: number }[];
  }) {
    return this.door(Prisma.sql`SELECT automation_saga_start(${JSON.stringify(input)}::jsonb) AS j`);
  }

  async sagaStartHttp(raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      code,
      correlation_id: uuidSchema.optional(),
      context: z.record(z.string(), z.unknown()).optional(),
      steps: z.array(z.object({
        step_key: z.string().trim().min(1).max(120),
        compensation_key: z.string().trim().min(1).max(120).optional(),
        max_attempts: z.number().int().min(1).max(20).optional(),
      }).strict()).min(1).max(50),
    }).strict(), raw);
    return this.sagaStart(b);
  }

  /** POST /settings/automation-reliability/sagas/{id}/step-results */
  async sagaStepResult(id: string, raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      step_key: z.string().trim().min(1).max(120),
      ok: z.boolean(),
      error: z.string().max(500).optional(),
      result: z.unknown().optional(),
    }).strict(), raw);
    return this.door(Prisma.sql`
      SELECT automation_saga_step_result(${uuidParam(id)}::uuid, ${JSON.stringify(b)}::jsonb) AS j`);
  }

  /** POST /settings/automation-reliability/sagas/{id}/compensation-results */
  async sagaCompensationResult(id: string, raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      step_key: z.string().trim().min(1).max(120),
      ok: z.boolean(),
      error: z.string().max(500).optional(),
    }).strict(), raw);
    return this.door(Prisma.sql`
      SELECT automation_saga_compensation_result(${uuidParam(id)}::uuid, ${JSON.stringify(b)}::jsonb) AS j`);
  }

  /** POST /settings/automation-reliability/service-identities (+ PUT .../{id}) */
  async saveIdentity(raw: unknown, id?: string) {
    await this.requireEdit();
    const b = parse(identitySchema, raw);
    const { reason: r, version, ...identity } = b;
    return this.door(Prisma.sql`
      SELECT admin_save_service_identity(${JSON.stringify(identity)}::jsonb, ${r}::text,
        ${id ? uuidParam(id) : null}::uuid, ${version ?? null}::int) AS j`);
  }

  /** OPS-04 adapter: may this identity do this scope now? Fail closed. */
  async authorizeIdentity(identityCode: string, scope: string) {
    return this.door<{ allowed: boolean; reason?: string }>(Prisma.sql`
      SELECT automation_service_identity_authorize(${identityCode}::text, ${scope}::text) AS j`);
  }

  /** POST /settings/automation-reliability/service-identities/{code}/authorizations */
  async authorizeIdentityHttp(identityCode: string, raw: unknown) {
    await this.requireView();
    const b = parse(z.object({ scope: z.string().trim().min(1).max(80) }).strict(), raw);
    return this.authorizeIdentity(identityCode, b.scope);
  }

  /** PUT /settings/automation-reliability/job-ownership */
  async saveJobOwnership(raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({
      job_code: z.string().trim().min(1).max(120),
      owner_user_id: optUuid,
      fallback_owner_user_id: optUuid,
      service_identity_id: optUuid,
      reason,
    }).strict(), raw);
    const { reason: r, ...ownership } = b;
    return this.door(Prisma.sql`
      SELECT admin_save_job_ownership(${JSON.stringify(ownership)}::jsonb, ${r}::text) AS j`);
  }

  /** POST /settings/automation-reliability/ownership-transfers: manual transfer for one user. */
  async transferOwnership(raw: unknown) {
    await this.requireEdit();
    const b = parse(z.object({ user_id: uuidSchema, reason }).strict(), raw);
    return this.door(Prisma.sql`
      SELECT automation_ownership_transfer(${b.user_id}::uuid, ${b.reason}::text) AS j`);
  }

  /** OPS-05 + POST /settings/automation-reliability/dry-runs: report only, nothing executes. */
  async dryRun(raw: unknown) {
    await this.requireView();
    const b = parse(z.object({
      rule_id: uuidSchema.optional(),
      trigger: z.record(z.string(), z.unknown()).optional(),
      actions: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
    }).strict(), raw);
    return this.door(Prisma.sql`SELECT automation_dry_run(${JSON.stringify(b)}::jsonb) AS j`);
  }

  /** GET /settings/automation-reliability/rules/{id}/activation-check */
  async activationCheck(id: string) {
    await this.requireView();
    return this.door(Prisma.sql`
      SELECT automation_flow_activation_check(${uuidParam(id)}::uuid) AS j`);
  }
}
