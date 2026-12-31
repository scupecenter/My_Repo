import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { aiDraftErrors, rolloutLineErrors } from "./rollout-plan.rules";
import { comparePlans, exportMspdi, exportXer, parseMspdi, parseXer, scheduleQuality } from "./schedule-exchange"; // FEAT-24

const uuid = z.string().uuid();
const reason = z.string().trim().min(3).max(1000);
const code = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/);
const refs = z.array(z.string().trim().min(1).max(200)).max(100).default([]);
const lineBody = z.object({
  site_code: z.string().trim().min(1).max(80),
  activity_code: code,
  activity_name_en: z.string().trim().max(200).nullable().optional(),
  activity_name_ar: z.string().trim().max(200).nullable().optional(),
  wbs_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/).nullable().optional(),
  parent_wbs_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/).nullable().optional(),
  milestone_code: z.string().trim().min(1).max(60).nullable().optional(),
  plc_stage_code: code.nullable().optional(),
  planned_start: z.string().date().nullable().optional(),
  planned_finish: z.string().date().nullable().optional(),
  duration_days: z.number().int().min(1).max(3650).default(1),
  effort_days: z.number().int().min(0).max(36500).default(0),
  skill_code: z.string().trim().max(60).nullable().optional(),
  sequence_no: z.number().int().min(0).nullable().optional(),
  predecessor_activity_codes: z.array(code).max(50).default([]),
  resource_refs: refs, material_refs: refs, quality_refs: refs, safety_refs: refs,
  contractor_id: uuid.nullable().optional(),
  assignee_user_id: uuid.nullable().optional(),
}).strict();
const importBody = z.object({
  reason: reason.optional(),
  project_id: uuid,
  code,
  name_en: z.string().trim().min(1).max(200),
  name_ar: z.string().trim().max(200).nullable().optional(),
  source_kind: z.enum(["file", "api", "manual", "ai_draft"]).default("file"),
  source_name: z.string().trim().max(300).nullable().optional(),
  source_hash: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  document_id: uuid.nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200),
  ai_rationale: z.object({
    summary: z.string().trim().min(1).max(4000),
    confidence: z.number().min(0).max(1),
    sources: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  }).strict().nullable().optional(),
  lines: z.array(lineBody).min(1).max(50000),
}).strict();
const settingsBody = z.object({
  reason,
  enabled: z.boolean().optional(),
  import: z.object({
    max_lines: z.number().int().min(1).max(50000).optional(),
    require_source_hash: z.boolean().optional(),
    allow_unmatched_sites: z.boolean().optional(),
    duplicate_policy: z.enum(["reject", "skip"]).optional(),
  }).strict().optional(),
  generation: z.object({
    create_task_instances: z.boolean().optional(),
    create_wbs_nodes: z.boolean().optional(),
    require_wbs_enabled: z.boolean().optional(),
    update_planned_dates: z.boolean().optional(),
    never_touch_done: z.literal(true).optional(),
    hide_removed_lines: z.boolean().optional(),
  }).strict().optional(),
  approval: z.object({
    require_approval: z.boolean().optional(),
    separation_of_duties: z.boolean().optional(),
    ai_draft_requires_human: z.literal(true).optional(),
  }).strict().optional(),
  notifications: z.object({
    notify_on_preview: z.boolean().optional(),
    notify_on_approved: z.boolean().optional(),
    notify_on_applied: z.boolean().optional(),
    notify_project_members: z.boolean().optional(),
    notify_system_admins: z.boolean().optional(),
  }).strict().optional(),
  ai: z.object({ enabled: z.boolean().optional(), draft_only: z.literal(true).optional() }).strict().optional(),
  dashboard: z.object({ show_in_pmo: z.boolean().optional() }).strict().optional(),
  retention: z.object({ keep_versions: z.number().int().min(1).max(200).optional() }).strict().optional(),
}).strict();
const overrideBody = z.object({
  reason,
  scope_kind: z.enum(["portfolio", "project", "site_type"]),
  scope_id: uuid.nullable().optional(),
  site_type: z.string().trim().min(1).max(80).nullable().optional(),
  settings: settingsBody.omit({ reason: true }),
}).strict();
const decideBody = z.object({ reason, decision: z.enum(["approved", "rejected"]) }).strict();
const applyBody = z.object({ reason: reason.optional() }).strict();

type JsonRow = Record<string, unknown>;

/**
 * ISDP-01 Rollout Plan / One Plan (9799): settings off by default; view is dashboard view,
 * execute reuses the overrides.reassign grant, approve is the governance route, configure is
 * admin.settings — no new permission key. All state changes go through the definer doors.
 */
@Injectable()
export class RolloutPlanService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> {
    return this.door.rawDoorResult<T>(sql);
  }
  private async settingsRaw() {
    return this.one<{ settings: { enabled: boolean }; version: number }>(
      Prisma.sql`SELECT rollout_settings_json() AS result`);
  }
  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.settingsRaw();
  }
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason: r, ...cfg } = parse(settingsBody, raw);
    return this.one(Prisma.sql`SELECT admin_save_rollout_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS result`);
  }
  async saveOverride(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const body = parse(overrideBody, raw);
    return this.one(Prisma.sql`SELECT rollout_override_save(${JSON.stringify(body)}::jsonb) AS result`);
  }
  private async requireEnabled() {
    const s = await this.settingsRaw();
    if (!s.settings.enabled) throw new ProblemException(404, "not_found", { detail: "Rollout plan is off." });
    return s.settings;
  }
  private async requireExecute() {
    const regions = await this.access.regions("overrides.reassign", "administer");
    if (regions !== null && regions.length === 0) {
      throw new ProblemException(403, "action_forbidden",
        { detail: "Only a lead (the reassign grant) or a System Admin imports or applies a rollout plan." });
    }
  }
  async listPlans(auth: AuthContext, projectId?: string) {
    await this.access.requireModuleView(auth, "dashboard");
    await this.requireEnabled();
    const pid = projectId ? parse(uuid, projectId) : null;
    return this.one(Prisma.sql`SELECT rollout_plans_json(${pid}::uuid) AS result`);
  }
  async getPlan(auth: AuthContext, id: string) {
    await this.access.requireModuleView(auth, "dashboard");
    await this.requireEnabled();
    return this.one(Prisma.sql`SELECT rollout_plan_json(${parse(uuid, id)}::uuid) AS result`);
  }
  async metrics(auth: AuthContext, projectId?: string) {
    await this.access.requireModuleView(auth, "dashboard");
    await this.requireEnabled();
    const pid = projectId ? parse(uuid, projectId) : null;
    return this.one(Prisma.sql`SELECT rollout_metrics(${pid}::uuid) AS result`);
  }
  async importPlan(_auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    await this.requireExecute();
    const body = parse(importBody, raw);
    return this.stage(body);
  }
  /** AI/Ask door: the proposal becomes a draft plan only; a human reviews, approves and applies. */
  async aiDraft(_auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    await this.requireExecute();
    const body = parse(importBody, raw);
    const errors = aiDraftErrors(body as never);
    if (errors.length) {
      throw new ProblemException(422, "validation_failed", { detail: errors.join(" ") });
    }
    const staged = await this.stage({ ...body, source_kind: "ai_draft" }) as JsonRow;
    return { ...staged, draft_only: true, requires_human_review: true,
      note: "AI draft staged. Preview the Diff, then a human decider approves and applies." };
  }
  private async stage(body: z.infer<typeof importBody>) {
    const lineErrors = rolloutLineErrors(body.lines);
    if (lineErrors.length) {
      throw new ProblemException(422, "validation_failed",
        { detail: lineErrors.map((e) => `Line ${e.line}: ${e.message}`).join(" ") });
    }
    const sourceHash = body.source_hash
      ?? createHash("sha256").update(JSON.stringify(body.lines)).digest("hex");
    return this.one(Prisma.sql`SELECT rollout_plan_import(${JSON.stringify({ ...body, source_hash: sourceHash })}::jsonb) AS result`);
  }
  async preview(_auth: AuthContext, id: string) {
    await this.requireEnabled();
    await this.requireExecute();
    return this.one(Prisma.sql`SELECT rollout_plan_preview(${parse(uuid, id)}::uuid) AS result`);
  }
  async decide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    await this.requireEnabled();
    const body = parse(decideBody, raw);
    return this.one(Prisma.sql`SELECT rollout_plan_decide(${parse(uuid, id)}::uuid, ${JSON.stringify(body)}::jsonb) AS result`);
  }
  async apply(_auth: AuthContext, id: string, raw: unknown) {
    await this.requireEnabled();
    await this.requireExecute();
    const body = parse(applyBody, raw ?? {});
    return this.one(Prisma.sql`SELECT rollout_plan_apply(${parse(uuid, id)}::uuid, ${JSON.stringify(body)}::jsonb) AS result`);
  }

  // ---- FEAT-24: schedule exchange (MSPDI/XER) and quality check ----
  private scheduleBody(raw: unknown): [Record<string, unknown>, string] {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return [payload, String(reason)];
  }
  private scheduleTasks(format: string, content: string) {
    return format === 'xer' ? parseXer(content) : parseMspdi(content);
  }
  async scheduleDashboard(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one(Prisma.sql`SELECT schedule_dashboard_json() AS result`);
  }
  async schedulePreview(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload, reason] = this.scheduleBody(raw);
    const format = payload.format === 'xer' ? 'xer' : 'mspdi';
    const content = String(payload.content ?? '');
    const tasks = this.scheduleTasks(format, content);
    const quality = scheduleQuality(tasks,
      new Date().toISOString().slice(0, 10));
    const body = { format, file_name: String(payload.file_name ?? ''),
      plan_id: payload.plan_id ?? null,
      content_hash: createHash('sha256').update(content).digest('hex'),
      tasks, quality };
    return this.one(Prisma.sql`SELECT schedule_exchange_preview(
      ${JSON.stringify(body)}::jsonb, ${reason}::text) AS result`);
  }
  async scheduleDecide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload, reason] = this.scheduleBody(raw);
    return this.one(Prisma.sql`SELECT schedule_exchange_decide(
      ${parse(uuid, id)}::uuid, ${JSON.stringify(payload)}::jsonb,
      ${reason}::text) AS result`);
  }
  async scheduleExport(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload] = this.scheduleBody(raw);
    const from = payload.format === 'xer' ? 'xer' : 'mspdi';
    const to = payload.to_format === 'xer' || payload.to_format === 'mspdi'
      ? payload.to_format : from;
    const tasks = this.scheduleTasks(from, String(payload.content ?? ''));
    return { format: to, task_count: tasks.length,
      content: to === 'xer' ? exportXer(tasks) : exportMspdi(tasks) };
  }
  async scheduleCompare(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const [payload] = this.scheduleBody(raw);
    const format = payload.format === 'xer' ? 'xer' : 'mspdi';
    return { differences: comparePlans(
      this.scheduleTasks(format, String(payload.contractor ?? '')),
      this.scheduleTasks(format, String(payload.internal ?? ''))) };
  }
}
