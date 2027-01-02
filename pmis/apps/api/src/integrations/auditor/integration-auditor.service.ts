import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { applyContext, jobContext } from '../../common/context';
import { parse, reasonSchema, uuidSchema } from '../../common/zod';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbService } from '../../db/db.service';
import { Prisma } from '../../generated/prisma/client';
import { gated } from '../../jobs/job-gate';
import { JobRunsService } from '../../jobs/job-runs.service';
import { unifiedScheduler } from '../../jobs/unified-scheduler';
import { DbDoorService } from '../../platform/db-door';
import { AiService } from '../../ai/ai.service';
import { AUDITOR_RULES, auditorSettingsSchema } from './auditor-settings';

type Json = Record<string, unknown>;
const TICK_MS = 60_000;

const overviewQuery = z.object({
  state: z.enum(['open', 'acknowledged', 'resolved', 'suppressed']).optional(),
  rule: z.enum(AUDITOR_RULES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  cursor: z.string().trim().max(200).optional(),
}).strict();
const saveSettingsBody = z.object({
  settings: auditorSettingsSchema,
  version: z.number().int().min(1).optional(),
  reason: reasonSchema,
}).strict();
const findingActionBody = z.object({
  action: z.enum(['acknowledge', 'resolve', 'suppress', 'reopen']),
  suppress_days: z.number().int().min(1).max(365).optional(),
  reason: reasonSchema,
}).strict();
const reasonBody = z.object({ reason: reasonSchema }).strict();

/**
 * INT-EXEC-AUDITOR (migration 202701021300): the integration execution
 * auditor. The registered `integration_auditor` job ticks every minute
 * (gated + single-operation locked like every background pass); the
 * database door enforces the configured interval and scans the existing
 * integration engines in bounded batches, recording deduplicated
 * findings and alerting System Admins through the central notifications
 * unit. Admin doors: admin.integrations or admin.settings view/edit,
 * a reason on every change, audited in the database doors.
 */
@Injectable()
export class IntegrationAuditorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('IntegrationAuditor');
  private busy: Promise<Json> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly doorSvc: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly ai: AiService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('integration_auditor', TICK_MS, () =>
      gated(this.db, 'integration_auditor', () => this.tick())
        .catch((e: unknown) => this.log.warn(
          `integration auditor tick failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`)));
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('integration_auditor');
    if (this.busy) await this.busy.catch(() => undefined);
  }

  /** One scheduled pass; the door itself enforces enabled + interval. */
  tick(): Promise<Json> {
    if (this.busy) return this.busy;
    const p = this.pass().finally(() => { this.busy = null; });
    this.busy = p;
    return p;
  }

  private async pass(): Promise<Json> {
    const result = await this.doorSvc.rawDoorJInOwnTransaction<Json>(
      (tx) => applyContext(tx, jobContext('integration_auditor')),
      Prisma.sql`SELECT integration_auditor_tick() AS j`);
    if (result.skipped) return result;
    const run = await this.runs.start('integration_auditor');
    await this.runs.finish(run, 'ok',
      Number(result.new ?? 0) + Number(result.updated ?? 0), null, result);
    return result;
  }

  // ------------------------------------------------------------- admin doors
  async overview(_auth: AuthContext, rawQuery: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'view')
      .catch(() => this.access.requireAdmin('admin.settings', 'view'));
    const q = parse(overviewQuery, rawQuery ?? {});
    return this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_auditor_overview(${q.state ?? null}::text, ${q.rule ?? null}::text,
        ${q.limit}::int, ${q.cursor ?? null}::text) AS j`);
  }

  async saveSettings(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(saveSettingsBody, raw);
    return this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_save_integration_auditor_settings(${JSON.stringify(b.settings)}::jsonb,
        ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }

  async findingAction(_auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const fid = parse(uuidSchema, id);
    const b = parse(findingActionBody, raw);
    return this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_auditor_finding_action(${fid}::uuid, ${b.action}::text,
        ${b.reason}::text, ${b.suppress_days ?? null}::int) AS j`);
  }

  /**
   * Advisory AI explanation of the open findings (Gemini ruling):
   * optional separate layer, explicit ai.view + ai_read.integrations
   * scope enforced by the context door (403 without them), bounded by
   * the ai settings caps, can_execute=false hard, HITL mandatory - the
   * answer only proposes; a human applies actions through the
   * finding-action door. Disabling the layer never stops the engine.
   */
  async aiExplain(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'view')
      .catch(() => this.access.requireAdmin('admin.settings', 'view'));
    const b = parse(z.object({
      question: z.string().trim().max(1000).optional(),
    }).strict(), raw ?? {});
    const ctx = await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_auditor_ai_context() AS j`);
    const language = ctx.language === 'ar' || ctx.language === 'en' ? ctx.language : undefined;
    const prompt = [
      'You are an advisory assistant for an integration execution auditor.',
      'Explain the findings, rank the likely root causes, and propose next steps for a human operator.',
      'You must never execute, approve, resolve, suppress or change anything: can_execute=false, human-in-the-loop is mandatory.',
      'Use only the ids, counts and evidence given; never invent payloads, secrets or records.',
      b.question ? `Operator question: ${b.question}` : '',
      `Findings context: ${JSON.stringify({ counts: ctx.counts, findings: ctx.findings })}`,
    ].filter(Boolean).join('\n');
    const r = await this.ai.runFeature('summarize', prompt, [], [],
      language ? { language } : {});
    const advice = r.text.slice(0, Number(ctx.max_advice_chars ?? 4000));
    await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_auditor_ai_record(${advice.length}::int) AS j`);
    return {
      advice, can_execute: false, hitl_required: true,
      findings_considered: Array.isArray(ctx.findings) ? ctx.findings.length : 0,
    };
  }

  /** Run one audit scan now (admin override; same door as the tick). */
  async runNow(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(reasonBody, raw);
    return this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_auditor_run(${b.reason}::text) AS j`);
  }
}
