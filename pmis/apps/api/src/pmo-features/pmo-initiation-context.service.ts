/**
 * Initiation-context face of PmoFeaturesService, split out of
 * pmo-features.service.ts (SKILLS-FIX-20261218-26). No behaviour change:
 * PmoFeaturesService extends this class, so every door keeps its name,
 * signature and SQL. admin()/settings() live here because the initiation
 * doors and the remaining feature doors both use them.
 */
import { createHash } from "node:crypto";
const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { PmoJsonDoorService } from "../platform/pmo-json-door.service";
import { Prisma } from "../generated/prisma/client";
import { plcChangeSettingsFromStored } from "./plc-change-feasibility-rules";
import {
  assessInitiationContext,
  planInitiationApply,
  supersedeConfigurationItem,
  CHANGE_AUTOMATION_DEFAULTS,
} from "./initiation-stakeholder-configuration-rules";
import { Ai48Store } from "../ai-design48/persisted";
import {
  initiationCommunicationReleaseSchema,
  initiationContextApplySchema,
  initiationContextAssessSchema,
  initiationContextUndoSchema,
} from "./pmo-features.schema";

export abstract class PmoInitiationContextService extends PmoJsonDoorService {
  protected async admin(): Promise<void> {
    await this.access.requireAdmin("admin.settings", "edit");
  }


  /** GET /settings/pmo-features */
  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT pmo_features_settings_json() AS j`);
  }

  /** PUT /settings/pmo-features */
  /**
   * POST /pmo-features/initiation/context-assess: compute-only
   * initiation stakeholder/communications + configuration/change
   * context check. The stored plc_* settings alone gate it (the body
   * cannot supply or widen them); nothing is written and nothing is
   * sent, and a disabled block or the kill switch refuses closed.
   */
  async assessInitiationContext(auth: AuthContext, raw: unknown) {
    const mp = ((raw as { mirror_preview?: Record<string, unknown> } | null)?.mirror_preview) ?? {};
    const mirror_preview = 'supersedeConfigurationItem' in mp
      ? mirrorOk(supersedeConfigurationItem(...(mp.supersedeConfigurationItem as Parameters<typeof supersedeConfigurationItem>))) : null;
    const b = parse(initiationContextAssessSchema, raw);
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    const settings = plcChangeSettingsFromStored(stored);
    try {
      if (!settings.plc_change_enabled || settings.plc_kill_switch) {
        throw new Error("initiation context assessment is disabled in the stored settings");
      }
      const grants = await this.initiationGrants(auth);
      const bool = (v: unknown, fallback: boolean) =>
        (typeof v === "boolean" ? v : fallback);
      return { ...assessInitiationContext({
        actor: {
          userId: this.userId(auth),
          grants,
          proposedByAi: b.proposed_by_ai === true,
        },
        settings: {
          notifyStakeholdersOnDecision: bool(
            stored.notify_stakeholders_on_decision,
            CHANGE_AUTOMATION_DEFAULTS.notifyStakeholdersOnDecision),
          refreezeBaselineOnApproval: bool(
            stored.refreeze_baseline_on_approval,
            CHANGE_AUTOMATION_DEFAULTS.refreezeBaselineOnApproval),
          updateCommunicationPlanOnApproval: bool(
            stored.update_communication_plan_on_approval,
            CHANGE_AUTOMATION_DEFAULTS.updateCommunicationPlanOnApproval),
          automationNeedsApprovedChange: true,
          requesterCannotApprove: true,
        },
        decision: b.change?.decision
          ? {
              decision: b.change.decision,
              decidedBy: this.userId(auth),
              reason: b.change.decision_reason ?? "",
            }
          : null,
        stakeholders: b.stakeholders.map((x) => ({
          id: x.id, projectCode: x.project_code, phaseCode: x.phase_code,
          name: x.name, role: x.role, influence: x.influence, interest: x.interest,
          ownerId: x.owner_id, channel: x.channel, cadence: x.cadence,
          decisionRights: x.decision_rights,
        })),
        communications: b.communications.map((x) => ({
          id: x.id, projectCode: x.project_code, stakeholderIds: x.stakeholder_ids,
          subject: x.subject, channel: x.channel, state: x.state,
          releasedBy: x.released_by,
        })),
        configurationItems: b.configuration_items.map((x) => ({
          id: x.id, projectCode: x.project_code, name: x.name, kind: x.kind,
          version: x.version, state: x.state, ownerId: x.owner_id,
          baselineVersion: x.baseline_version, relations: x.relations,
          approvedBy: x.approved_by,
        })),
        change: this.initiationChange(b.change),
      }), mirror_preview };
    } catch (e) {
      throw problems.validation([
        { path: "/initiation", code: "invalid", message: e instanceof Error ? e.message : String(e) },
      ]);
    }
  }


  /** The one initiation change mapping (snake_case body to the rules shape). */
  private initiationChange(change: z.infer<typeof initiationContextAssessSchema>["change"]) {
    return change
      ? {
          id: change.id, projectCode: change.project_code, title: change.title,
          justification: change.justification, scopeIn: change.scope_in,
          scopeOut: change.scope_out, impacts: change.impacts,
          configurationItemIds: change.configuration_item_ids,
          notifyStakeholderIds: change.notify_stakeholder_ids,
          requestedBy: change.requested_by,
          currentBaselineVersion: change.current_baseline_version,
        }
      : null;
  }

  private initiationStore(): Ai48Store {
    return new Ai48Store(this.door.underlyingDb(), this.access);
  }

  private async initiationGrants(auth: AuthContext): Promise<string[]> {
    const grants: string[] = [];
    for (const [module_, action] of [
      ["approvals", "approve"], ["change_control", "approve"],
      ["change_control", "view"], ["change_control", "edit"],
      ["dashboard", "view"],
    ] as const) {
      if (await this.access.hasGrant(auth, module_, action)) {
        grants.push(`${module_}.${action}`);
      }
    }
    return grants;
  }

  /**
   * POST /pmo-features/initiation/context-apply: live writing of an
   * assessed initiation context through the existing doors only —
   * stakeholders and communication plans/items (9697), change
   * requests/decisions and baseline re-freeze (9692), configuration
   * items and the context receipt as ai48 records (PLC-072), notices
   * through the ai48 outbox into the unified notification centre.
   * The stored settings gate it; an AI proposal applies as drafts
   * only (no decision, no release, no notice); a decision needs a
   * real approve grant and never comes from the requester. The
   * idempotency key replays the stored receipt; a different payload
   * under the same key conflicts.
   */
  async applyInitiationContext(auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(initiationContextApplySchema, raw);
    const assessed = await this.assessInitiationContext(auth, {
      proposed_by_ai: b.proposed_by_ai,
      stakeholders: b.stakeholders,
      communications: b.communications,
      configuration_items: b.configuration_items,
      change: b.change,
    });
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    const bool = (v: unknown, fallback: boolean) =>
      (typeof v === "boolean" ? v : fallback);
    const automation = {
      notifyStakeholdersOnDecision: bool(
        stored.notify_stakeholders_on_decision,
        CHANGE_AUTOMATION_DEFAULTS.notifyStakeholdersOnDecision),
      refreezeBaselineOnApproval: bool(
        stored.refreeze_baseline_on_approval,
        CHANGE_AUTOMATION_DEFAULTS.refreezeBaselineOnApproval),
      updateCommunicationPlanOnApproval: bool(
        stored.update_communication_plan_on_approval,
        CHANGE_AUTOMATION_DEFAULTS.updateCommunicationPlanOnApproval),
      automationNeedsApprovedChange: true as const,
      requesterCannotApprove: true as const,
    };
    const grants = await this.initiationGrants(auth);
    const actor = this.userId(auth);
    let plan;
    try {
      plan = planInitiationApply({
        proposedByAi: b.proposed_by_ai === true,
        actorId: actor,
        grants,
        change: this.initiationChange(b.change),
        decision: b.change?.decision ?? null,
        releaseCommunicationIds: b.release_communication_ids ?? [],
        hasBaselineVersion: Boolean(b.baseline_version_id),
        settings: automation,
      });
    } catch (e) {
      throw problems.validation([
        { path: "/initiation", code: "invalid", message: e instanceof Error ? e.message : String(e) },
      ]);
    }
    const store = this.initiationStore();
    const payloadHash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
    const existing = (await store.listRecords("PLC-072", "initiation-context", null, 50))
      .find((r) => (r.payload as Record<string, unknown>).idempotency_key === b.idempotency_key);
    if (existing) {
      const payload = existing.payload as Record<string, unknown>;
      if (payload.payload_hash !== payloadHash) {
        throw problems.validation([
          { path: "/idempotency_key", code: "conflict", message: "idempotency key was already used with a different initiation payload" },
        ]);
      }
      return { ...(payload.receipt as Record<string, unknown>), replayed: true };
    }
    const projectCode = assessed.dashboard.projectCode ?? b.change?.project_code ?? "PMIS";
    const stakeholderIds = new Map<string, string>();
    for (const s of b.stakeholders) {
      const saved = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
          SELECT pmo_stakeholder_save(${s.existing_id ?? null}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${s.name}::text, ${s.role}::text, ${s.influence}::integer, ${s.interest}::integer, ${`initiation ${s.phase_code}; owner ${s.owner_id}; ${s.channel}/${s.cadence}; rights ${s.decision_rights.join(", ")}`}::text, ${b.reason}::text, ${s.row_version ?? null}::int) AS j`);
      stakeholderIds.set(s.id, String(saved.id));
    }
    const planSaved = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
        SELECT pmo_communication_plan_save(NULL::uuid, ${b.portfolio_id}::uuid, ${`Initiation ${projectCode}`}::text, ${null}::text, ${"draft"}::text, ${b.reason}::text, NULL::int) AS j`);
    const communicationPlanId = String(planSaved.id);
    const communicationItemIds = new Map<string, string>();
    for (const c of b.communications) {
      const stakeholderCadence = c.stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.cadence)
        .find((x) => x && ["daily", "weekly", "monthly", "on_event"].includes(x));
      const cadence = c.cadence ?? stakeholderCadence ?? "weekly";
      const audience = c.stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.name ?? id).join(", ");
      const item = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
          SELECT pmo_communication_item_save(${communicationPlanId}::uuid, ${audience}::text, ${c.channel === "in-app" ? "in_app" : c.channel}::text, ${cadence}::text, ${c.subject}::text, ${null}::date, ${b.reason}::text) AS j`);
      communicationItemIds.set(c.id, String(item.id));
    }
    const configurationRecordIds = new Map<string, string>();
    for (const item of b.configuration_items) {
      const record = await store.saveRecord({
        item: "PLC-072", kind: "initiation-configuration-item",
        id: item.record_id ?? null,
        title: `Configuration ${item.name} v${item.version}`,
        payload: { configuration_item: item as unknown as Record<string, unknown> },
        links: [
          { type: "project", id: item.project_code },
          ...item.relations.map((r) => ({ type: "configuration_item", id: r })),
        ],
        status: item.state === "approved" ? "approved"
          : item.state === "superseded" ? "closed" : "open",
        project: item.project_code,
      });
      configurationRecordIds.set(item.id, record.id);
    }
    let changeId: string | null = null;
    let decisionResult: Record<string, unknown> | null = null;
    let refreezeResult: Record<string, unknown> | null = null;
    const supersededRecordIds: string[] = [];
    if (b.change) {
      if (!b.change.existing_id && !b.board_id) {
        throw problems.validation([
          { path: "/board_id", code: "required", message: "creating an initiation change needs its change board" },
        ]);
      }
      const impact = [
        ...Object.entries(b.change.impacts).map(([dimension, text]) => ({ dimension, text })),
        {
          scope_in: b.change.scope_in, scope_out: b.change.scope_out,
          configuration_item_ids: b.change.configuration_item_ids,
          notify_stakeholder_ids: b.change.notify_stakeholder_ids,
          current_baseline_version: b.change.current_baseline_version,
        },
      ];
      const status = plan.draftOnly ? "draft" : "submitted";
      const savedChange = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
          SELECT pmo_change_request_save(${b.change.existing_id ?? null}::uuid, ${b.board_id ?? null}::uuid, ${b.portfolio_id}::uuid, ${b.programme_id ?? null}::uuid, ${b.project_id ?? null}::uuid, ${null}::text, ${b.baseline_version_id ?? null}::uuid, ${b.change.title}::text, ${b.change_kind ?? "scope"}::text, ${b.change.justification}::text, ${JSON.stringify(impact)}::jsonb, ${status}::text, ${b.reason}::text, ${b.change.row_version ?? null}::int) AS j`);
      changeId = String(savedChange.id);
      if (b.change.decision) {
        decisionResult = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
            SELECT pmo_change_decide(${changeId}::uuid, ${b.change.decision === "approved" ? "approve" : "reject"}::text, ${b.change.decision_reason ?? b.reason}::text) AS j`);
        if (b.change.decision === "approved") {
          for (const itemId of b.change.configuration_item_ids) {
            const item = b.configuration_items.find((x) => x.id === itemId);
            const recordId = configurationRecordIds.get(itemId);
            if (!item || !recordId) continue;
            await store.saveRecord({
              item: "PLC-072", kind: "initiation-configuration-item", id: recordId,
              title: `Configuration ${item.name} v${item.version}`,
              payload: { configuration_item: { ...item, state: "superseded" } as unknown as Record<string, unknown> },
              links: [{ type: "project", id: item.project_code },
                ...item.relations.map((r) => ({ type: "configuration_item", id: r }))],
              status: "closed", project: item.project_code,
            });
            const next = await store.saveRecord({
              item: "PLC-072", kind: "initiation-configuration-item",
              title: `Configuration ${item.name} v${item.version + 1}`,
              payload: {
                configuration_item: {
                  ...item, version: item.version + 1, state: "approved",
                  baseline_version: b.change.current_baseline_version + 1,
                  approved_by: actor,
                } as unknown as Record<string, unknown>,
              },
              links: [{ type: "project", id: item.project_code },
                { type: "supersedes", id: recordId },
                { type: "change", id: changeId },
                ...item.relations.map((r) => ({ type: "configuration_item", id: r }))],
              status: "approved", project: item.project_code,
            });
            supersededRecordIds.push(recordId);
            configurationRecordIds.set(itemId, next.id);
          }
          if (automation.refreezeBaselineOnApproval && b.baseline_version_id) {
            refreezeResult = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
                SELECT pmo_baseline_refreeze(${b.baseline_version_id}::uuid, ${changeId}::uuid, ${b.reason}::text) AS j`);
          }
          if (automation.updateCommunicationPlanOnApproval) {
            await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
                SELECT pmo_communication_plan_save(${communicationPlanId}::uuid, ${b.portfolio_id}::uuid, ${`Initiation ${projectCode}`}::text, ${null}::text, ${"active"}::text, ${b.reason}::text, NULL::int) AS j`);
          }
        }
      }
    }
    const receipt: Record<string, unknown> = {
      assessed,
      plan,
      stakeholder_ids: Object.fromEntries(stakeholderIds),
      communication_plan_id: communicationPlanId,
      communication_item_ids: Object.fromEntries(communicationItemIds),
      configuration_record_ids: Object.fromEntries(configurationRecordIds),
      superseded_record_ids: supersededRecordIds,
      change_id: changeId,
      decision: decisionResult,
      refreeze: refreezeResult,
      released_communication_ids: [] as string[],
      undoable: plan.undoable,
      writes: true,
      sends: false,
    };
    const contextRecord = await store.saveRecord({
      item: "PLC-072", kind: "initiation-context",
      title: `Initiation context ${projectCode}`,
      payload: {
        idempotency_key: b.idempotency_key,
        payload_hash: payloadHash,
        context: {
          portfolio_id: b.portfolio_id, project_id: b.project_id ?? null,
          project_code: projectCode,
          stakeholders: b.stakeholders, communications: b.communications,
          configuration_items: b.configuration_items, change: b.change,
        } as unknown as Record<string, unknown>,
        receipt,
      },
      links: [
        { type: "portfolio", id: b.portfolio_id },
        ...(changeId ? [{ type: "change", id: changeId }] : []),
        { type: "communication_plan", id: communicationPlanId },
        ...[...configurationRecordIds.values()].map((id) => ({ type: "configuration_item", id })),
      ],
      status: b.change?.decision === "approved" ? "approved"
        : b.change?.decision === "rejected" ? "rejected" : "open",
      idempotencyKey: b.idempotency_key,
      project: projectCode,
    });
    receipt.context_record_id = contextRecord.id;
    receipt.version = contextRecord.version;
    // Release + decision notices ride the ai48 outbox (unified
    // notification centre); planning alone sent nothing.
    const releaseIds = b.release_communication_ids ?? [];
    if (releaseIds.length) {
      await this.releaseInitiationCommunications(auth, contextRecord.id, releaseIds, b.reason);
      receipt.released_communication_ids = releaseIds;
      receipt.sends = true;
    }
    if (plan.writes.includes("notify-stakeholders") && b.change?.decision) {
      const recipients = [...new Set(b.change.notify_stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.user_id)
        .filter((x): x is string => Boolean(x)))];
      for (const recipient of recipients) {
        await store.notify(contextRecord.id, recipient,
          `Initiation change ${b.change.decision}: ${b.change.title}`,
          b.change.decision_reason ?? b.reason, "/pmo/initiation").catch(() => undefined);
      }
      receipt.sends = recipients.length > 0;
    }
    const saved = await store.saveRecord({
      item: "PLC-072", kind: "initiation-context", id: contextRecord.id,
      title: `Initiation context ${projectCode}`,
      payload: {
        idempotency_key: b.idempotency_key, payload_hash: payloadHash,
        context: (contextRecord.payload as Record<string, unknown>).context as Record<string, unknown>,
        receipt,
      },
      links: contextRecord.links as Array<Record<string, unknown>>,
      status: contextRecord.status, project: projectCode,
    });
    receipt.version = saved.version;
    return { ...receipt, replayed: false };
  }

  /** Release planned initiation communications: approver grant only,
   * plan goes active, stakeholder users are notified through the
   * ai48 outbox. Idempotent per communication. */
  private async releaseInitiationCommunications(
    auth: AuthContext,
    contextRecordId: string,
    communicationIds: string[],
    reason: string,
  ): Promise<Record<string, unknown>> {
    const grants = await this.initiationGrants(auth);
    if (!grants.includes("approvals.approve") && !grants.includes("change_control.approve")) {
      throw problems.validation([
        { path: "/release", code: "forbidden", message: "releasing an initiation communication needs approvals.approve" },
      ]);
    }
    const store = this.initiationStore();
    const record = await store.getRecord(contextRecordId);
    if (record.kind !== "initiation-context") {
      throw problems.validation([
        { path: "/context_record_id", code: "invalid", message: "that record is not an initiation context" },
      ]);
    }
    const payload = record.payload as Record<string, unknown>;
    const context = payload.context as Record<string, unknown>;
    const receipt = payload.receipt as Record<string, unknown>;
    const released: string[] = [...((receipt.released_communication_ids as string[] | undefined) ?? [])];
    const fresh = communicationIds.filter((id) => !released.includes(id));
    for (const id of fresh) {
      const comm = (context.communications as Array<Record<string, unknown>>)
        .find((c) => c.id === id);
      if (!comm) {
        throw problems.validation([
          { path: "/communication_id", code: "invalid", message: `unknown initiation communication ${id}` },
        ]);
      }
      const recipients = [...new Set((comm.stakeholder_ids as string[])
        .map((sid) => (context.stakeholders as Array<Record<string, unknown>>)
          .find((s) => s.id === sid)?.user_id)
        .filter((x): x is string => Boolean(x)))];
      for (const recipient of recipients) {
        await store.notify(record.id, recipient, String(comm.subject),
          `Initiation communication released: ${String(comm.subject)}`,
          "/pmo/initiation").catch(() => undefined);
      }
      released.push(id);
    }
    if (fresh.length) {
      await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
          SELECT pmo_communication_plan_save(${String(receipt.communication_plan_id)}::uuid, ${String(context.portfolio_id)}::uuid, ${`Initiation ${String(context.project_code)}`}::text, ${null}::text, ${"active"}::text, ${reason}::text, NULL::int) AS j`);
      receipt.released_communication_ids = released;
      receipt.sends = true;
      const saved = await store.saveRecord({
        item: "PLC-072", kind: "initiation-context", id: record.id,
        title: record.title,
        payload: { ...payload, receipt },
        links: record.links as Array<Record<string, unknown>>,
        status: record.status, project: record.project_code,
      });
      return { context_record_id: record.id, version: saved.version,
        released_communication_ids: released, replayed: false };
    }
    return { context_record_id: record.id, version: record.version,
      released_communication_ids: released, replayed: true };
  }

  /** POST /pmo-features/initiation/communications/release */
  async releaseInitiationCommunication(auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(initiationCommunicationReleaseSchema, raw);
    return this.releaseInitiationCommunications(
      auth, b.context_record_id, [b.communication_id], b.reason);
  }

  /**
   * POST /pmo-features/initiation/context/:id/undo: undo a live
   * apply before any change decision — configuration drafts close,
   * the communication plan returns to draft and the context record
   * stops. A decided change is never undone here; reversing it is a
   * new change request.
   */
  async undoInitiationContext(auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(initiationContextUndoSchema, raw);
    const store = this.initiationStore();
    const record = await store.getRecord(parse(uuidSchema, id));
    if (record.kind !== "initiation-context") {
      throw problems.validation([
        { path: "/id", code: "invalid", message: "that record is not an initiation context" },
      ]);
    }
    const payload = record.payload as Record<string, unknown>;
    const receipt = payload.receipt as Record<string, unknown>;
    if (receipt.decision || receipt.undoable === false) {
      throw problems.validation([
        { path: "/undo", code: "invalid", message: "a decided initiation change cannot be undone; raise a new change request" },
      ]);
    }
    for (const recordId of Object.values((receipt.configuration_record_ids as Record<string, string> | undefined) ?? {})) {
      const item = await store.getRecord(recordId).catch(() => null);
      if (item && item.status === "open") {
        await store.transition(recordId, "closed", b.reason, { undone: true });
      }
    }
    const context = payload.context as Record<string, unknown>;
    await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
        SELECT pmo_communication_plan_save(${String(receipt.communication_plan_id)}::uuid, ${String(context.portfolio_id)}::uuid, ${`Initiation ${String(context.project_code)}`}::text, ${null}::text, ${"draft"}::text, ${b.reason}::text, NULL::int) AS j`);
    const saved = await store.transition(record.id, "stopped", b.reason, { undone: true });
    return { context_record_id: record.id, version: saved.version, undone: true };
  }

}
