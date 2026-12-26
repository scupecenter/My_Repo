import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { applyContext } from "../common/context";
import { ProblemException } from "../common/problem";
import { DbCallService } from "../db/db-call.service";
import { DbService } from "../db/db.service";
import { DurableJobsService, NonRetryableJobError, type ClaimedJob } from "../jobs/durable-jobs.service";
import { MeetingsService } from "../meetings/meetings.service";
import { RegistersService } from "../registers/registers.service";
import { capabilityRegistryRefusal } from "./ai-governance";
import { AI_ACTION_JOB_KIND } from "./ai-actions.service";
import {
  aiActionEntry,
  aiActionHardDeny,
  aiActionsEnvLock,
  normalizeAiActionsSettings,
  parseAiActionPayload,
  resolveAiActionMode,
  type AiActionCapability,
} from "./ai-actions.rules";

type Json = Record<string, unknown>;

/**
 * ProposalExecutor: the ONLY executor of governed AI action proposals.
 * It is independent of the AI (can_execute=false stays hard for the model);
 * it claims work from the durable-job outbox (99981), then rechecks —
 * under the acting user's signed context, in the named project, FORCE RLS
 * beneath — hard-deny, external-party, capability registry, permissions,
 * kill switch / mode / caps / env lock, TTL and the payload ETag, before
 * running the effect through the existing services/doors as that user.
 * A policy stop releases the proposal back to suggest_only; it is never
 * executed silently and never marked failed for being stopped.
 */
@Injectable()
export class AiActionsExecutorService implements OnApplicationBootstrap {
  constructor(
    private readonly db: DbService,
    private readonly door: DbCallService,
    private readonly jobs: DurableJobsService,
    private readonly registers: RegistersService,
    private readonly meetings: MeetingsService,
  ) {}

  onApplicationBootstrap(): void {
    this.jobs.register(AI_ACTION_JOB_KIND, (job) => this.run(job));
  }

  /** Acting-user context for existing services. No session is forged: the
   * database context is signed with userId=acting_user_id (via=job), so
   * rights, regions and FORCE RLS derive from the acting user alone. */
  private actingAuth(userId: string): AuthContext {
    return {
      session: { id: "", authMethod: "local", csrfToken: "", createdAt: new Date(),
        lastActivityAt: new Date(), expiresAt: new Date(), stepupAt: null,
        twoFactor: false, dbNow: new Date() },
      user: { id: userId, email: "", displayName: "", employeeId: null, phone: null,
        status: "active", locale: "ar", theme: "", uiBrand: null, brand: "" },
      state: { isAdmin: false, hasAssignment: true, mustChange: false, pending: false,
        guest: null, externalGuest: false },
      ip: null, live: false,
    } as AuthContext;
  }

  private async run(job: ClaimedJob): Promise<Json> {
    const proposalId = String(job.payload.proposal_id ?? "");
    const actingUserId = String(job.payload.acting_user_id ?? "");
    if (!proposalId || !actingUserId) throw new NonRetryableJobError("ai action job missing proposal/actor");
    return this.door.clientTransaction(async (tx) => {
      await applyContext(tx, { ip: null, userAgent: null, requestId: null,
        via: "job", jobName: "ai_action_executor", userId: actingUserId });
      return this.db.runIn(tx, () => this.runInContext(proposalId, actingUserId, job.payload.undo === true));
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  private async runInContext(proposalId: string, actingUserId: string, undo: boolean): Promise<Json> {
    const claim = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_claim(${proposalId}::uuid) AS r`);
    if (claim.acting_user_id !== actingUserId) {
      throw new NonRetryableJobError("acting user mismatch");
    }
    if (undo) return this.runUndo(claim);
    if (claim.status === "applied") return { id: proposalId, status: "applied", replayed: true };
    if (claim.status !== "confirmed" && claim.status !== "auto_approved") {
      return { id: proposalId, status: claim.status, executed: false };
    }
    const capability = claim.capability as AiActionCapability;
    const payload = (claim.payload ?? {}) as Record<string, unknown>;
    const roles = (claim.roles ?? []) as string[];
    // Recheck 1: hard deny + external party, exactly as at propose time.
    const deny = aiActionHardDeny({ capability, payload, roles });
    if (deny) {
      await this.door.result(Prisma.sql`
        SELECT public.ai_action_hard_deny_audit(${capability}::text,
          ${claim.project_id}::uuid, ${deny.reason}::text) AS r`);
      return this.finish(proposalId, false, "hard_denied", null, null);
    }
    // Recheck 2: capability registry + ai.write permission.
    const entry = aiActionEntry(capability);
    const refusal = entry
      ? (capabilityRegistryRefusal(entry.registry_layer, entry.registry_capability, roles)
        ?? (entry.registry_layer === "registers"
          ? null
          : capabilityRegistryRefusal(entry.registry_layer, entry.registry_capability, roles)))
      : "unknown capability";
    const registryRefusal = refusal && entry?.registry_layer === "registers"
      && refusal.includes("not in the capability registry")
      ? capabilityRegistryRefusal("registers", "register_review", roles)
      : refusal;
    if (registryRefusal || claim.has_ai_write !== true) {
      return this.release(proposalId, registryRefusal ?? "ai.write permission no longer held");
    }
    // Proposal-only hard stop: Impact Evaluation / Risk Review /
    // Governance Memo can never execute, whatever a stored row claims.
    if (entry?.proposal_only) {
      return this.release(proposalId,
        "proposal-only capability (can_execute=false) never executes");
    }
    // Recheck 3: kill switch / mode / caps / env lock at execution time.
    const settings = normalizeAiActionsSettings(claim.settings as Record<string, unknown>);
    const decision = resolveAiActionMode({
      capability, settings, envLock: aiActionsEnvLock(),
      auto_today: Number(claim.auto_today ?? 0),
      auto_user_hour: Number(claim.auto_user_hour ?? 0),
      auto_user_day: Number(claim.auto_user_day ?? 0),
      auto_project_day: Number(claim.auto_project_day ?? 0),
      cost_today: null,
    });
    const wasAuto = claim.status === "auto_approved";
    if (decision.mode === "off" || decision.mode === "suggest_only"
      || (wasAuto && !decision.auto)) {
      return this.release(proposalId, `policy stop at execution: ${decision.reason}`);
    }
    if (!wasAuto && decision.mode !== "confirm_to_run" && decision.mode !== "auto_low_risk") {
      return this.release(proposalId, `mode ${decision.mode} does not run confirmed proposals`);
    }
    // Recheck 4: typed payload still valid; TTL + project membership +
    // permission are rechecked inside ai_action_begin.
    let typed: Record<string, unknown>;
    try {
      typed = parseAiActionPayload(capability, payload);
    } catch {
      return this.finish(proposalId, false, "invalid_payload", null, null);
    }
    const begun = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_begin(${proposalId}::uuid) AS r`);
    if (begun.status === "applied") return { id: proposalId, status: "applied", replayed: true };
    try {
      const { result, undoPayload } = await this.apply(capability, typed, this.actingAuth(actingUserId), claim);
      return this.finish(proposalId, true, null, result, undoPayload);
    } catch (e) {
      const code = e instanceof ProblemException ? e.code : "execution_failed";
      // Optimistic-concurrency refusal (stale ETag) is a clean failure,
      // recorded immutably; the proposal is never retried blindly.
      return this.finish(proposalId, false, code, null, null);
    }
  }

  private async release(proposalId: string, reason: string): Promise<Json> {
    const row = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_release(${proposalId}::uuid, ${reason}::text) AS r`);
    return { id: proposalId, status: row.status, executed: false, released: reason };
  }

  private async finish(id: string, ok: boolean, error: string | null,
    result: Json | null, undo: Json | null): Promise<Json> {
    const row = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_finish(${id}::uuid, ${ok}::boolean, ${error}::text,
        ${result ? JSON.stringify(result) : null}::jsonb,
        ${undo ? JSON.stringify(undo) : null}::jsonb) AS r`);
    return { id, status: row.status, executed: ok, can_execute: false };
  }

  /** Existing persisted AI-record door (12087): internal drafts, self
   * reminders, draft tasks and notification drafts live there, owned by
   * the acting user, never sent anywhere by this executor. */
  private async saveInternalRecord(kind: string, title: string, payload: Json,
    projectId: string, dueAt: string | null, idempotencyKey: string): Promise<Json> {
    return this.door.result<Json>(Prisma.sql`
      SELECT public.ai48_record_save('AI-ACTIONS'::text, ${kind}::text, NULL::uuid,
        ${title}::text, ${JSON.stringify(payload)}::jsonb, '[]'::jsonb,
        ${projectId}::text, NULL::int, 'draft'::text, ${idempotencyKey}::text,
        ${dueAt}::timestamptz) AS r`);
  }

  private async apply(capability: AiActionCapability, p: Record<string, unknown>,
    auth: AuthContext, claim: Json): Promise<{ result: Json; undoPayload: Json | null }> {
    const projectId = String(claim.project_id);
    const proposalId = String(claim.id);
    switch (capability) {
      case "ticket.classify": {
        const key = String(p.register_key ?? "issues");
        const before = await this.registers.get(auth, key, String(p.record_id));
        const data = { ...((before.data ?? {}) as Json) };
        const undoPayload = { register_key: key, record_id: p.record_id,
          category: data.category ?? null, priority: data.priority ?? null };
        const after = await this.registers.update(auth, key, String(p.record_id),
          `"${String(p.expected_version)}"`,
          { data: { category: p.category, ...(p.priority ? { priority: p.priority } : {}) } });
        return { result: { record_id: p.record_id, version: after.version ?? null }, undoPayload };
      }
      case "record.add_tag": {
        const key = String(p.register_key);
        const before = await this.registers.get(auth, key, String(p.record_id));
        const data = { ...((before.data ?? {}) as Json) };
        const tags = Array.isArray(data.tags) ? [...(data.tags as string[])] : [];
        const undoPayload = { register_key: key, record_id: p.record_id, tags };
        if (!tags.includes(String(p.tag))) tags.push(String(p.tag));
        const after = await this.registers.update(auth, key, String(p.record_id),
          `"${String(p.expected_version)}"`, { data: { tags } });
        return { result: { record_id: p.record_id, tags, version: after.version ?? null }, undoPayload };
      }
      case "draft.save_internal": {
        const r = await this.saveInternalRecord("internal_draft", String(p.title),
          { body: p.body, register_key: p.register_key ?? null, record_id: p.record_id ?? null },
          projectId, null, `ai-action:${proposalId}`);
        return { result: { draft_id: r.id ?? null }, undoPayload: { record_id: r.id ?? null } };
      }
      case "reminder.create_self": {
        const r = await this.saveInternalRecord("reminder_self", String(p.title),
          { note: p.note ?? null, remind_at: p.remind_at, owner_only: true },
          projectId, String(p.remind_at), `ai-action:${proposalId}`);
        return { result: { reminder_id: r.id ?? null, remind_at: p.remind_at },
          undoPayload: { record_id: r.id ?? null } };
      }
      case "task.create_draft": {
        const r = await this.saveInternalRecord("task_draft", String(p.title),
          { description: p.description ?? null, site_id: p.site_id ?? null, draft: true },
          projectId, (p.due_at as string | undefined) ?? null, `ai-action:${proposalId}`);
        return { result: { task_draft_id: r.id ?? null }, undoPayload: { record_id: r.id ?? null } };
      }
      case "change_control.create_draft": {
        // Real change_control register fields only; state stays entry/draft
        // through the register door, approval is a human CCB/steering act.
        const created = await this.registers.create(auth, "change_control", {
          ...(p.site_id ? { site_id: p.site_id } : {}),
          data: {
            change_id: `AI-DRAFT-${proposalId.slice(0, 8)}`,
            change_type: p.change_type ?? "Scope Change",
            change_scope: p.change_scope ?? "Field",
            field_item: p.field_item ?? p.title,
            old_value: p.old_value ?? null,
            new_value: p.new_value ?? p.description ?? null,
            reason: p.reason ?? p.description ?? p.title,
            request_date: new Date().toISOString().slice(0, 10),
            ...(p.affected_task_code ? { affected_task_code: p.affected_task_code } : {}),
            ai_draft: true, ai_draft_title: p.title,
          },
        });
        return { result: { record_id: created.id ?? null },
          undoPayload: { register_key: "change_control", record_id: created.id ?? null,
            withdraw: true } };
      }
      case "meeting.extract_action_items": {
        const items = p.items as { text: string; owner_hint?: string; due_at?: string }[];
        for (const item of items) {
          const body = [item.text,
            item.owner_hint ? `(${item.owner_hint})` : "",
            item.due_at ? `due ${item.due_at}` : ""].filter(Boolean).join(" ").slice(0, 500);
          await this.meetings.addDecision(auth, String(p.meeting_id), { body });
        }
        return { result: { meeting_id: p.meeting_id, items: items.length },
          undoPayload: { meeting_id: p.meeting_id, items: items.map((i) => i.text) } };
      }
      case "notification.send_internal_draft": {
        // Draft only: recipients are internal user ids, nothing is sent.
        const r = await this.saveInternalRecord("notification_draft", String(p.title),
          { body: p.body, recipient_user_ids: p.recipient_user_ids, sent: false },
          projectId, null, `ai-action:${proposalId}`);
        return { result: { notification_draft_id: r.id ?? null, sent: false },
          undoPayload: { record_id: r.id ?? null } };
      }
      default:
        throw new NonRetryableJobError(`unknown capability ${capability}`);
    }
  }

  private async runUndo(claim: Json): Promise<Json> {
    const proposalId = String(claim.id);
    if (claim.status !== "undoing") return { id: proposalId, status: claim.status, undone: false };
    const capability = claim.capability as AiActionCapability;
    const undo = (claim.undo_payload ?? {}) as Json;
    const auth = this.actingAuth(String(claim.acting_user_id));
    try {
      switch (capability) {
        case "ticket.classify": {
          const cur = await this.registers.get(auth, String(undo.register_key), String(undo.record_id));
          await this.registers.update(auth, String(undo.register_key), String(undo.record_id),
            `"${String(cur.version)}"`,
            { data: { category: undo.category, priority: undo.priority } });
          break;
        }
        case "record.add_tag": {
          const cur = await this.registers.get(auth, String(undo.register_key), String(undo.record_id));
          await this.registers.update(auth, String(undo.register_key), String(undo.record_id),
            `"${String(cur.version)}"`, { data: { tags: undo.tags ?? [] } });
          break;
        }
        case "change_control.create_draft": {
          // Withdraw the draft through the normal register door (a state
          // field, never a delete: delete is hard-denied for AI actions).
          const cur = await this.registers.get(auth, "change_control", String(undo.record_id));
          const curData = (cur.data ?? {}) as Json;
          // Never stomp a human move: withdraw only a still-entry AI draft.
          if (curData.ai_draft !== true || curData.withdrawn === "Yes"
              || (cur.state !== undefined && cur.state !== "entry" && cur.state !== "draft")) {
            throw new NonRetryableJobError("change_control draft was moved by a human; undo refused");
          }
          const data = { ...curData, withdrawn: "Yes", ai_draft_withdrawn: true };
          await this.registers.update(auth, "change_control", String(undo.record_id),
            `"${String(cur.version)}"`, { data });
          break;
        }
        case "meeting.extract_action_items":
          // Decisions are append-only meeting history; undo records the
          // withdrawal as a compensating decision instead of deleting.
          await this.meetings.addDecision(auth, String(undo.meeting_id),
            { body: "AI-extracted action items withdrawn by undo." });
          break;
        default: {
          // Internal draft/reminder/task/notification records: withdraw
          // via the same persisted-record door (status, never delete).
          if (undo.record_id) {
            await this.door.result(Prisma.sql`
              SELECT public.ai48_record_save('AI-ACTIONS'::text, 'withdrawn'::text,
                ${String(undo.record_id)}::uuid, NULL::text, NULL::jsonb, NULL::jsonb,
                NULL::text, NULL::int, 'withdrawn'::text, NULL::text, NULL::timestamptz) AS r`);
          }
        }
      }
      const row = await this.door.result<Json>(Prisma.sql`
        SELECT public.ai_action_undo_finish(${proposalId}::uuid, ${true}::boolean, NULL::text) AS r`);
      return { id: proposalId, status: row.status, undone: true };
    } catch (e) {
      const code = e instanceof ProblemException ? e.code : "undo_failed";
      const row = await this.door.result<Json>(Prisma.sql`
        SELECT public.ai_action_undo_finish(${proposalId}::uuid, ${false}::boolean, ${code}::text) AS r`);
      return { id: proposalId, status: row.status, undone: false, error: code };
    }
  }
}

/** Item 22: the one named ProposalExecutor (alias of the sole executor service). */
export const ProposalExecutor = AiActionsExecutorService;
