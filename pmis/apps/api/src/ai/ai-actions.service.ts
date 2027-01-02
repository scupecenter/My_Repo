import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { DbService } from "../db/db.service";
import { IdempotencyService } from "../db/idempotency.service";
import { DurableJobsService } from "../jobs/durable-jobs.service";
import { capabilityRegistryRefusal } from "./ai-governance";
import {
  AI_ACTION_CAPABILITIES,
  aiActionEntry,
  aiActionHardDeny,
  aiActionModeFromUi,
  aiActionProposalBody,
  aiActionsEnvLock,
  aiActionsSettingsPutBody,
  aiActionsSettingsView,
  normalizeAiActionsSettings,
  parseAiActionPayload,
  resolveAiActionMode,
  type AiActionCapability,
  type AiActionExecutionMode,
} from "./ai-actions.rules";

export const AI_ACTION_JOB_KIND = "ai.action.execute";

type Json = Record<string, unknown>;

/**
 * Governed AI actions API service. The model/human caller submits exactly
 * one structured Action Proposal; this service never executes it inline.
 * Confirmed or auto-eligible proposals are enqueued on the durable-job
 * outbox (99981) in the same transaction as the confirm/propose write, and
 * the independent ProposalExecutor runs them as the acting user.
 * can_execute=false is hard (ai-governance.ts + DB CHECK): every response
 * carries it, and no path here can flip it.
 */
@Injectable()
export class AiActionsService {
  constructor(
    private readonly db: DbService,
    private readonly door: DbCallService,
    private readonly jobs: DurableJobsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  private async roles(): Promise<string[]> {
    const r = await this.door.result<string[]>(
      Prisma.sql`SELECT public.ai_action_caller_roles() AS r`);
    return r ?? [];
  }

  private async settings(projectId: string | null): Promise<ReturnType<typeof normalizeAiActionsSettings>> {
    const raw = await this.door.result<Record<string, unknown>>(
      Prisma.sql`SELECT public.ai_actions_settings_json(${projectId}::uuid) AS r`);
    return normalizeAiActionsSettings(raw);
  }

  /** Hard deny = 403 + immutable audit row, committed before the error. */
  private async hardDeny(capability: string, projectId: string | null, reason: string): Promise<never> {
    await this.door.result(Prisma.sql`
      SELECT public.ai_action_hard_deny_audit(${capability}::text, ${projectId}::uuid, ${reason}::text) AS r`);
    throw new ProblemException(403, "action_forbidden", {
      detail: reason, commit: true,
      extra: { can_execute: false, hard_denied: true },
    });
  }

  /** Capability Registry gate (main registry today, #4440 enumeration when
   * it lands): the specific register pair is tried first, then the main
   * generic pair; external roles refuse on both. Fail-closed. */
  private registryRefusal(capability: AiActionCapability, roles: string[]): string | null {
    const entry = aiActionEntry(capability)!;
    const specific = capabilityRegistryRefusal(entry.registry_layer, entry.registry_capability, roles);
    if (!specific) return null;
    if (entry.registry_layer === "registers" && specific.includes("not in the capability registry")) {
      return capabilityRegistryRefusal("registers", "register_review", roles);
    }
    return specific;
  }

  async state(auth: AuthContext, projectId: string | null): Promise<Json> {
    const roles = await this.roles();
    const settings = await this.settings(projectId);
    const envLock = aiActionsEnvLock();
    return {
      can_execute: false,
      enabled: settings.enabled,
      settings,
      env_lock: { restricted: envLock.restricted, circuit_open: envLock.circuit_open,
        cost_cap_per_day: envLock.cost_cap_per_day },
      internal: !auth.state?.guest && !auth.state?.externalGuest && roles.length > 0,
      capabilities: Object.keys(settings.modes),
    };
  }

  async propose(auth: AuthContext, raw: unknown, idempotencyKey?: string): Promise<Json> {
    const b = parse(aiActionProposalBody, raw);
    const clientId = idempotencyKey ?? b.client_id;
    return this.idempotency.run(auth.user.id, "ai.actions.propose", idempotencyKey, b,
      () => this.proposeInner(auth, b, clientId));
  }

  private async proposeInner(
    auth: AuthContext,
    b: ReturnType<typeof aiActionProposalBody.parse>,
    clientId: string,
  ): Promise<Json> {
    const roles = await this.roles();
    const guest = !!(auth.state?.guest || auth.state?.externalGuest);
    // 1. Hard deny first, before any payload trust: 403 + audit.
    const deny = aiActionHardDeny({ capability: b.capability, payload: b.payload, roles, guest });
    if (deny) await this.hardDeny(b.capability, b.project_id, deny.reason);
    const capability = b.capability as AiActionCapability;
    // The advisory data_gaps review needs explicit ai.view plus the
    // ai_read.data_gaps scope, on top of the ai.write right the propose
    // door checks in the database. Refusal is the same audited 403
    // hard-deny path; disabling AI never stops the data_gaps engine.
    if (capability === "data_gaps.review") {
      const can = await this.door.result<boolean>(Prisma.sql`
        SELECT (public.app_has_permission(public.app_actor(), 'ai', 'view')
                AND public.ai_read_scopes() @> '["data_gaps"]'::jsonb) AS r`);
      if (can !== true) {
        await this.hardDeny(capability, b.project_id,
          "Data gaps review proposals need the explicit ai.view permission and the ai_read.data_gaps scope");
      }
    }
    // 2. Restricted material stays local-only (on-prem, no external users).
    if (b.sensitivity === "restricted" && b.provider === "external") {
      await this.hardDeny(capability, b.project_id,
        "Restricted material is local-only; external provider refused");
    }
    // 3. Capability Registry gate over server-resolved roles.
    const refusal = this.registryRefusal(capability, roles);
    if (refusal) await this.hardDeny(capability, b.project_id, refusal);
    // 4. Typed payload, strict.
    let payload: Record<string, unknown>;
    try {
      payload = parseAiActionPayload(capability, b.payload);
    } catch {
      throw problems.validation([{ path: "/payload", code: "invalid",
        message: `Payload does not match the typed schema for ${capability}.` }]);
    }
    const payloadDeny = aiActionHardDeny({ capability, payload, roles, guest });
    if (payloadDeny) await this.hardDeny(capability, b.project_id, payloadDeny.reason);
    // Proposal-only change_control capabilities (Impact Evaluation, Risk
    // Review, Governance Memo) must cite their sources: at least one
    // citation from the registers / deterministic engine, or no proposal.
    if (aiActionEntry(capability)?.proposal_only && !(b.citations?.length)) {
      throw problems.validation([{ path: "/citations", code: "invalid",
        message: `${capability} is proposal-only and requires citations from the registers/deterministic engine.` }]);
    }
    // 5. Settings + mode. Counters are re-read by the executor claim; at
    // propose time auto eligibility uses the same resolver with the
    // counters the claim door will recompute (0 here only widens to
    // auto_approved, which the executor rechecks and releases if capped).
    const settings = await this.settings(b.project_id);
    if (!settings.enabled) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "Governed AI actions are off (ai.actions.enabled=false).",
        extra: { can_execute: false },
      });
    }
    const decision = resolveAiActionMode({
      capability, settings, envLock: aiActionsEnvLock(),
      auto_today: 0, auto_user_hour: 0, cost_today: null,
    });
    if (decision.mode === "off") {
      throw new ProblemException(403, "action_forbidden", {
        detail: `Capability ${capability} is off.`, extra: { can_execute: false },
      });
    }
    const row = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_propose(${clientId}::text, ${capability}::text,
        ${b.project_id}::uuid, ${JSON.stringify(payload)}::jsonb,
        ${b.instruction ?? null}::text, ${b.provider ?? null}::text,
        ${b.model ?? null}::text, ${decision.mode}::text, ${decision.auto}::boolean,
        ${JSON.stringify(b.citations ?? [])}::jsonb) AS r`);
    if (decision.auto && row.status === "auto_approved") {
      await this.enqueue(row);
    }
    return { ...row, can_execute: false, executed: false,
      execution_mode: decision.mode, mode_reason: decision.reason,
      approval_required: !decision.auto };
  }

  /** Transactional outbox: enqueue joins the request transaction, so the
   * job exists exactly when the confirm/propose write commits. The
   * idempotency key makes a replayed enqueue return the first job. */
  private async enqueue(row: Json): Promise<void> {
    await this.jobs.enqueue({
      kind: AI_ACTION_JOB_KIND,
      payload: {
        proposal_id: row.id,
        acting_user_id: row.acting_user_id,
        project_id: row.project_id,
      },
      idempotencyKey: `ai-action:${String(row.id)}`,
    }, this.db.tx);
  }

  /** Proposals of the caller, plus the two flags the screen gates on:
   * whether governed actions are enabled at all, and whether this caller
   * may open the admin/reviewer log (the log door rechecks and 403s). */
  async list(auth: AuthContext, projectId: string | null, limit: number): Promise<Json> {
    const r = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_list(${projectId}::uuid, ${limit}::int) AS r`);
    const settings = await this.settings(projectId);
    return { ...r, enabled: settings.enabled, can_view_log: await this.canViewLog(auth) };
  }

  private async canViewLog(auth: AuthContext): Promise<boolean> {
    if (auth.state?.guest || auth.state?.externalGuest) return false;
    const r = await this.door.result<boolean>(Prisma.sql`
      SELECT public.ai_action_can_view_log() AS r`);
    return r === true;
  }

  /** Approve & Execute: queued on the outbox, never run inline. The web
   * card resends one idempotency_key on retry (body and header); a replay
   * returns the first answer instead of confirming twice. */
  async confirm(auth: AuthContext, id: string, raw: unknown,
    ifMatch: string | undefined, idempotencyKey?: string): Promise<Json> {
    const key = idempotencyKey
      ?? (raw as { idempotency_key?: unknown } | null)?.idempotency_key;
    const run = async (): Promise<Json> => {
      const version = ifMatch ? Number(ifMatch.replace(/"/g, "")) : null;
      const row = await this.door.result<Json>(Prisma.sql`
        SELECT public.ai_action_confirm(${id}::uuid,
          ${Number.isInteger(version) ? version : null}::int) AS r`);
      await this.enqueue(row);
      return { ...row, can_execute: false, executed: false, queued: true };
    };
    return typeof key === "string" && key
      ? this.idempotency.run(auth.user.id, `ai.actions.confirm:${id}`, key, { id }, run)
      : run();
  }

  /**
   * Edit before execute: only a pending proposal (status proposed, mode
   * suggest_only/confirm_to_run, inside its TTL) may change, only its
   * editable After fields, and the merged payload is revalidated against
   * the typed schema and the hard-deny list exactly as at propose time.
   * The original payload stays immutable; the edit lands in edited_payload
   * with an audit row, version/ETag moves, and the proposal stays proposed.
   */
  async edit(auth: AuthContext, id: string, raw: unknown,
    ifMatch: string | undefined): Promise<Json> {
    const body = (raw ?? {}) as {
      changes?: { field?: unknown; after?: unknown }[];
      after?: unknown; version?: unknown;
    };
    const current = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_get(${id}::uuid) AS r`);
    const capability = String(current.capability ?? "") as AiActionCapability;
    const roles = await this.roles();
    const guest = !!(auth.state?.guest || auth.state?.externalGuest);
    const deny = aiActionHardDeny({ capability, roles, guest });
    if (deny) await this.hardDeny(capability, (current.project_id as string) ?? null, deny.reason);
    const refusal = this.registryRefusal(capability, roles);
    if (refusal) await this.hardDeny(capability, (current.project_id as string) ?? null, refusal);
    const merged: Record<string, unknown> = {
      ...((current.payload ?? {}) as Record<string, unknown>),
    };
    const identity = new Set(["record_id", "register_key", "meeting_id", "expected_version"]);
    const applyField = (field: string, value: unknown): void => {
      if (identity.has(field)) {
        throw problems.validation([{ path: `/changes/${field}`, code: "invalid",
          message: `Field ${field} identifies the target and cannot be edited.` }]);
      }
      merged[field] = value;
    };
    if (Array.isArray(body.changes)) {
      for (const c of body.changes) {
        if (typeof c?.field !== "string" || !c.field) {
          throw problems.validation([{ path: "/changes", code: "invalid",
            message: "Each change needs a field name." }]);
        }
        applyField(c.field, c.after);
      }
    } else if (body.after && typeof body.after === "object" && !Array.isArray(body.after)) {
      for (const [field, value] of Object.entries(body.after as Record<string, unknown>)) {
        applyField(field, value);
      }
    } else {
      throw problems.validation([{ path: "/changes", code: "required",
        message: "Send changes[] or an after object." }]);
    }
    let payload: Record<string, unknown>;
    try {
      payload = parseAiActionPayload(capability, merged);
    } catch {
      throw problems.validation([{ path: "/changes", code: "invalid",
        message: `Edited payload does not match the typed schema for ${capability}.` }]);
    }
    const payloadDeny = aiActionHardDeny({ capability, payload, roles, guest });
    if (payloadDeny) {
      await this.hardDeny(capability, (current.project_id as string) ?? null, payloadDeny.reason);
    }
    const headerVersion = ifMatch ? Number(ifMatch.replace(/"/g, "")) : null;
    const version = Number.isInteger(headerVersion) ? headerVersion
      : (typeof body.version === "number" && Number.isInteger(body.version) ? body.version : null);
    const row = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_edit(${id}::uuid, ${JSON.stringify(payload)}::jsonb,
        ${version}::int) AS r`);
    return { ...row, can_execute: false, executed: false };
  }

  async reject(id: string, raw: unknown): Promise<Json> {
    const reason = (raw as { reason?: unknown } | null)?.reason;
    return this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_reject(${id}::uuid,
        ${typeof reason === "string" ? reason : null}::text) AS r`);
  }

  /** Undo is queued like execution: the executor performs the compensating
   * action as the acting user inside the undo window. Idempotent on the
   * card's key, like confirm. */
  async undo(auth: AuthContext, id: string, raw: unknown,
    ifMatch: string | undefined, idempotencyKey?: string): Promise<Json> {
    const key = idempotencyKey
      ?? (raw as { idempotency_key?: unknown } | null)?.idempotency_key;
    const run = async (): Promise<Json> => {
      const version = ifMatch ? Number(ifMatch.replace(/"/g, "")) : null;
      const row = await this.door.result<Json>(Prisma.sql`
        SELECT public.ai_action_undo_claim(${id}::uuid,
          ${Number.isInteger(version) ? version : null}::int) AS r`);
      await this.jobs.enqueue({
        kind: AI_ACTION_JOB_KIND,
        payload: { proposal_id: row.id, acting_user_id: row.acting_user_id,
          project_id: row.project_id, undo: true },
        idempotencyKey: `ai-action-undo:${String(row.id)}:${String(row.version)}`,
      }, this.db.tx);
      return { ...row, can_execute: false, queued: true };
    };
    return typeof key === "string" && key
      ? this.idempotency.run(auth.user.id, `ai.actions.undo:${id}`, key, { id }, run)
      : run();
  }

  /** AI Actions Log: admin/reviewer only. The SQL door is the gate (403
   * action_forbidden for everyone else); rows carry acting user, approver,
   * mode, capability, project, before/after, status, undo status, error. */
  async log(auth: AuthContext, projectId: string | null, limit: number): Promise<Json> {
    if (auth.state?.guest || auth.state?.externalGuest) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "The AI Actions Log is for admins and reviewers only.",
        extra: { can_execute: false },
      });
    }
    return this.door.result<Json>(Prisma.sql`
      SELECT public.ai_action_log(${projectId}::uuid, ${limit}::int) AS r`);
  }

  /** Governance settings state: web shape + aggregate version (newest
   * ai.actions.* global row) + can_edit (admin.settings edit; the write
   * door admin_save_setting rechecks it per key). */
  async settingsState(): Promise<Json> {
    const r = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_actions_settings_state_json() AS r`);
    const settings = normalizeAiActionsSettings(r.settings as Record<string, unknown>);
    return {
      settings: aiActionsSettingsView(settings),
      version: typeof r.version === "number" ? r.version : 0,
      can_edit: r.can_edit === true,
      can_execute: false,
    };
  }

  /**
   * Save governance settings through the one settings door: every changed
   * ai.actions.* key goes through admin_save_setting (owner door of the
   * Settings Key Matrix, reason + audit row per key, rollback =
   * admin_delete_setting to the next layer / registry default). All keys
   * write in the request transaction, so one refusal rolls the whole save
   * back. Validation is fail-closed: enabled must be boolean, modes must
   * name registered capabilities, auto and the allowlist only ever name
   * low-risk reversible capabilities, and a hard-denied name can never be
   * enabled here.
   */
  async putSettings(auth: AuthContext, raw: unknown, ifMatch: string | undefined): Promise<Json> {
    void auth;
    const b = parse(aiActionsSettingsPutBody, raw);
    const errors: { path: string; code: string; message: string }[] = [];
    const modes: Partial<Record<AiActionCapability, AiActionExecutionMode>> = {};
    for (const [cap, mode] of Object.entries(b.modes)) {
      const entry = aiActionEntry(cap);
      if (!entry) {
        errors.push({ path: `/modes/${cap}`, code: "invalid",
          message: aiActionHardDeny({ capability: cap })
            ? `Capability ${cap} is hard-denied and can never be enabled.`
            : `Capability ${cap} is not in the action registry.` });
        continue;
      }
      const stored = aiActionModeFromUi(mode);
      if (!stored) {
        errors.push({ path: `/modes/${cap}`, code: "invalid",
          message: `Mode ${mode} is not off|propose|confirm|auto.` });
        continue;
      }
      if (entry.proposal_only && stored !== "off" && stored !== "suggest_only") {
        errors.push({ path: `/modes/${cap}`, code: "invalid",
          message: `Capability ${cap} is proposal-only (can_execute=false); confirm/auto can never be set.` });
        continue;
      }
      if (stored === "auto_low_risk" && !(entry.risk === "low" && entry.reversible)) {
        errors.push({ path: `/modes/${cap}`, code: "invalid",
          message: `Capability ${cap} is ${entry.risk} risk; auto is low-risk reversible only.` });
        continue;
      }
      modes[entry.capability] = stored;
    }
    const allowlist: AiActionCapability[] = [];
    for (const cap of b.auto_allowlist) {
      const entry = aiActionEntry(cap);
      if (!entry || entry.risk !== "low" || !entry.reversible || entry.proposal_only) {
        errors.push({ path: "/auto_allowlist", code: "invalid",
          message: `Capability ${cap} cannot be auto-allowlisted (low-risk reversible only).` });
      } else if (!allowlist.includes(entry.capability)) {
        allowlist.push(entry.capability);
      }
    }
    for (const cap of AI_ACTION_CAPABILITIES) {
      if (modes[cap] === "auto_low_risk" && !allowlist.includes(cap)) {
        errors.push({ path: `/modes/${cap}`, code: "invalid",
          message: `Capability ${cap} is auto but not on the auto allowlist.` });
      }
    }
    if (errors.length) throw problems.validation(errors);
    const state = await this.door.result<Json>(Prisma.sql`
      SELECT public.ai_actions_settings_state_json() AS r`);
    if (state.can_edit !== true) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "AI actions governance needs the admin.settings edit right.",
        extra: { can_execute: false },
      });
    }
    const version = ifMatch ? Number(ifMatch.replace(/"/g, "")) : null;
    if (Number.isInteger(version) && version !== state.version) {
      throw new ProblemException(412, "precondition_failed", {
        detail: "Settings changed since they were read (ETag).",
        extra: { can_execute: false },
      });
    }
    const current = normalizeAiActionsSettings(state.settings as Record<string, unknown>);
    const writes: [string, unknown][] = [];
    const put = (key: string, value: unknown, before: unknown): void => {
      if (JSON.stringify(value) !== JSON.stringify(before)) writes.push([key, value]);
    };
    put("ai.actions.enabled", b.enabled, current.enabled);
    for (const cap of AI_ACTION_CAPABILITIES) {
      put(`ai.actions.modes.${cap}`, modes[cap] ?? "suggest_only",
        current.modes[cap] ?? "suggest_only");
    }
    put("ai.actions.auto_allowlist", allowlist, current.auto_allowlist);
    put("ai.actions.caps.per_user_daily", b.caps.per_user_daily, current.caps_per_user_daily);
    put("ai.actions.max_auto_per_day", b.caps.global_daily, current.max_auto_per_day);
    put("ai.actions.caps.per_project_daily", b.caps.per_project_daily, current.caps_per_project_daily);
    if (b.max_auto_per_user_hour !== undefined) {
      put("ai.actions.max_auto_per_user_hour", b.max_auto_per_user_hour,
        current.max_auto_per_user_hour);
    }
    put("ai.actions.proposal_ttl_hours", b.proposal_ttl_hours, current.proposal_ttl_hours);
    put("ai.actions.undo_window_minutes", b.undo_window_minutes, current.undo_window_minutes);
    for (const [key, value] of writes) {
      await this.door.result(Prisma.sql`
        SELECT public.admin_save_setting(${key}::text, 'global'::text, NULL::text,
          NULL::uuid, NULL::text, ${JSON.stringify(value)}::jsonb,
          ${b.reason}::text, NULL::int) AS r`);
    }
    return this.settingsState();
  }
}
