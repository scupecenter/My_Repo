import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { DbDoorService } from "../platform/db-door";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { clampTopRisks, clampTrendWeeks, effectivePmoRiskSettings, isResponseStatus, RESPONSE_STATUSES, trendDelta, trendDirection, validatePmoRiskSettings } from "./pmo-risk.rules";
import { ProblemException } from "../common/problem";
import {
  assertPlcRiskLinkConsistent,
  assessPlcGateRisks,
  bindPlcRiskToRegister,
  buildPlcRiskAiProposal,
  closePlcIssueByVerification,
  realisePlcRisk,
  type PlcRiskRecord,
  type PlcRiskResponse,
} from "./plc-risk";
import {
  INITIATION_RISK_PERMISSIONS, INITIATION_RISK_ROLE_MATRIX, assessInitiationRaid,
  assertInitiationRiskDraftApproved, assessInitiationRiskPlan, assessInitiationRiskRoleHolders,
  buildInitiationRiskAiDraft, transitionInitiationRiskAiDraft,
  effectiveInitiationRiskSettings, initiationRiskAuthority,
  type InitiationRaidEntry, type InitiationRiskPlan,
} from "./initiation-risk.rules";
import {
  assertPlcRiskDoorAccess,
  assertPlcRiskMobileDraft,
  buildPlcRiskEvent,
  effectivePlcRiskDoorSettings,
  mergePlcRiskDoorSettings,
  plcRiskDashboardRows,
  validatePlcRiskDoorSettings,
  type PlcRiskDoorKey,
} from "./plc-risk-doors";

const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
// PMO-05 (0.15.9905): thin service over the 9794 SQL functions. The SQL
// does the reading, the visibility check and the writing; this layer only
// passes the caller's regions and shapes the answers.
//
// Reads need the caller's risks VIEW regions; response writes need risks
// EDIT regions; settings need admin.settings. A caller with no regions at
// all gets { available: false } instead of an error, so the page can say
// the view is unavailable rather than failing.

@Injectable()
export class PmoRiskService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
  ) {}

  private async viewRegions(): Promise<number[] | null> {
    return this.access.regions("risks", "view");
  }

  private async editRegions(): Promise<number[] | null> {
    return this.access.requireRegions("risks", "edit");
  }

  private async unavailable() {
    return { available: false };
  }

  async aggregation(
    _auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    top: number | null,
  ) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return this.unavailable();
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_aggregation(${portfolioId}, ${siteId}, ${regions}, ${top === null ? null : clampTopRisks(top)}) AS result
    `);
    return result;
  }

  async exposureTrend(
    _auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    weeks: number | null,
  ) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return this.unavailable();
    const result = (await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_exposure_trend(${portfolioId}, ${siteId}, ${regions}, ${weeks === null ? null : clampTrendWeeks(weeks)}) AS result
    `)) as { items?: { exposure?: number | null }[] } | null;
    const pts = (result?.items ?? []).map((i) => i.exposure).filter((v): v is number => typeof v === "number");
    if (!result || pts.length < 2) return result;
    const before = pts[0]!, after = pts[pts.length - 1]!;
    return { ...result, trend_direction: trendDirection(before, after), trend_delta: trendDelta(before, after) };
  }

  async responses(_auth: AuthContext, riskId: string) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return { risk_id: riskId, items: [] };
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_responses_json(${riskId}, ${regions}) AS result
    `);
    return result;
  }

  async createResponse(
    _auth: AuthContext,
    riskId: string,
    body: {
      strategy: string;
      status?: string | null;
      owner?: string | null;
      due_date?: string | null;
      notes?: string | null;
      portfolio_id?: string | null;
      site_id?: string | null;
    },
  ) {
    if (body.status != null && !isResponseStatus(body.status)) {
      throw new ProblemException(422, "validation_failed", {
        detail: `status is one of: ${RESPONSE_STATUSES.join(", ")}.`,
      });
    }
    const regions = await this.editRegions();
    const result = await this.door.rawDoorResult<string>(Prisma.sql`
      SELECT public.pmo_risk_response_create(${riskId}, ${body.strategy}, ${body.status ?? null},
        ${body.owner ?? null}, ${body.due_date ?? null}, ${body.notes ?? null},
        ${body.portfolio_id ?? null}, ${body.site_id ?? null}, ${regions}) AS result
    `);
    return { id: result };
  }

  async updateResponse(
    _auth: AuthContext,
    responseId: string,
    body: {
      strategy?: string | null;
      status?: string | null;
      owner?: string | null;
      due_date?: string | null;
      notes?: string | null;
      row_version: number;
    },
  ) {
    if (!Number.isInteger(body.row_version) || body.row_version < 1) {
      throw new ProblemException(428, "precondition_required", {
        detail: "row_version (If-Match) is required to update a response.",
      });
    }
    if (body.status != null && !isResponseStatus(body.status)) {
      throw new ProblemException(422, "validation_failed", {
        detail: `status is one of: ${RESPONSE_STATUSES.join(", ")}.`,
      });
    }
    const regions = await this.editRegions();
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_response_update(${responseId}, ${body.strategy ?? null}, ${body.status ?? null},
        ${body.owner ?? null}, ${body.due_date ?? null}, ${body.notes ?? null},
        ${body.row_version}, ${regions}) AS result
    `);
    return result;
  }

  async captureSnapshot(
    _auth: AuthContext,
    body: { scope: string; site_id?: string | null; portfolio_id?: string | null },
  ) {
    const regions = await this.editRegions();
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_exposure_capture(${body.scope}, ${body.site_id ?? null}, ${body.portfolio_id ?? null}, ${regions}) AS result
    `);
    return result;
  }

  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "admin.settings");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_settings() AS result
    `);
    return effectivePmoRiskSettings(result);
  }

  async saveSettings(
    auth: AuthContext,
    body: { settings: Record<string, unknown>; reason: string; version: number },
  ) {
    if (!Number.isInteger(body.version) || body.version < 0) {
      throw new ProblemException(428, "precondition_required", {
        detail: "version (If-Match) is required to save pmo.risk settings.",
      });
    }
    await this.access.requireAdmin("admin.settings", "edit");
    const bad = validatePmoRiskSettings(body.settings);
    if (bad.length > 0) {
      throw new ProblemException(422, "validation_failed", {
        detail: `Invalid pmo.risk settings: ${bad.join(", ")}.`,
        errors: bad.map((k) => ({ path: `/settings/${k}`, code: "invalid" })),
      });
    }
    const current = await this.settings(auth);
    const merged = {
      trend_weeks:
        typeof body.settings.trend_weeks === "number"
          ? body.settings.trend_weeks
          : current.trend_weeks,
      snapshot_weekday:
        typeof body.settings.snapshot_weekday === "number"
          ? body.settings.snapshot_weekday
          : current.snapshot_weekday,
      top_risks:
        typeof body.settings.top_risks === "number"
          ? body.settings.top_risks
          : current.top_risks,
      include_closed:
        typeof body.settings.include_closed === "boolean"
          ? body.settings.include_closed
          : current.include_closed,
    };
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.admin_save_pmo_risk_settings(${JSON.stringify(merged)}::jsonb, ${body.reason}, ${body.version}) AS result
    `);
    return effectivePmoRiskSettings(result);
  }


  // --- PLC risk doors (carrier #3869): preview/read only, no write ---
  // The pure rules in plc-risk.ts decide; plc-risk-doors.ts names the
  // door, surface and permission. Current permission is re-checked on
  // every call from the caller's risks regions (view for the gate read
  // and the AI draft, edit for realise/close previews); membership
  // alone grants nothing. The writing SQL doors follow in this carrier
  // behind the same checks. AI/Ask stays proposal + diff + draft and
  // no door writes outside the system in the first release.

  /**
   * One preview door, decided from stored state only (audit 3): the
   * switch comes from the stored pmo.risk.plc settings (gate/realise/
   * close/ai), never fabricated locally, and the door permission is
   * granted only when the caller's real risks regions carry view
   * (gate/AI read) or edit (realise/close preview). A closed stored
   * switch or empty regions refuse before any preview is computed.
   */
  private async plcDoor(door: PlcRiskDoorKey, mode: "view" | "edit") {
    const regions = mode === "edit" ? await this.editRegions() : await this.viewRegions();
    const authorised = regions === null || regions.length > 0;
    const stored = await this.storedPlcSettings();
    const settings = effectivePlcRiskDoorSettings(stored?.settings);
    const permissions: Record<string, string> = {
      gate_assessment: "plc.risk.gate.read",
      realise_preview: "plc.risk.realise",
      close_verification_preview: "plc.risk.verify",
      ai_proposal: "plc.risk.propose",
    };
    const permission = permissions[door] ?? "";
    try {
      return assertPlcRiskDoorAccess({
        door,
        surface: "api",
        actorKind: "human",
        permissions: authorised && permission ? [permission] : [],
        settings,
      });
    } catch (e) {
      throw new ProblemException(403, "action_forbidden", {
        detail: e instanceof Error ? e.message : "PLC risk door refused.",
      });
    }
  }

  /** Stored PLC switch check for the writing doors (SQL re-checks). */
  private async requireStoredPlcSwitch(
    key: "gate_assessment_enabled" | "realise_preview_enabled" | "close_preview_enabled",
  ) {
    const stored = await this.storedPlcSettings();
    if (!effectivePlcRiskDoorSettings(stored?.settings)[key]) {
      throw new ProblemException(403, "action_forbidden", {
        detail: `This PLC risk door is disabled in stored settings (${key}); an admin enables it first.`,
      });
    }
  }

  /** Risks view regions, or admin.settings view (settings/draft reads). */
  private async requireRisksViewOrAdminSettings(auth: AuthContext): Promise<void> {
    const regions = await this.viewRegions();
    if (regions === null || regions.length > 0) return;
    await this.access.requireModuleView(auth, "admin.settings");
  }

  private plcRefused<T>(run: () => T): T {
    try {
      return run();
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, "invalid_transition", {
        detail: e instanceof Error ? e.message : "PLC risk preview refused.",
      });
    }
  }

  private plcRiskRecord(r: Record<string, unknown>): PlcRiskRecord & { responses: PlcRiskResponse[] } {
    const responses = Array.isArray(r.responses) ? r.responses : [];
    return {
      riskId: String(r.risk_id),
      title: String(r.title),
      projectId: String(r.project_id),
      plcVersionId: String(r.plc_version_id),
      stageId: String(r.stage_id),
      wbsPackageId: (r.wbs_package_id as string | null | undefined) ?? null,
      probability: Number(r.probability),
      impact: Number(r.impact),
      status: r.status as PlcRiskRecord["status"],
      ownerId: String(r.owner_id),
      rowVersion: Number(r.row_version),
      contentVersion: Number(r.content_version),
      realisedIssueId: (r.realised_issue_id as string | null | undefined) ?? null,
      responses: responses.map((x) => {
        const y = x as Record<string, unknown>;
        return {
          strategy: y.strategy as PlcRiskResponse["strategy"],
          status: y.status as PlcRiskResponse["status"],
          ownerId: String(y.owner_id),
          dueDate: String(y.due_date),
        };
      }),
    };
  }

  async plcGateAssessment(_auth: AuthContext, body: Record<string, unknown>) {
    await this.plcDoor("gate_assessment", "view");
    return this.plcRefused(() => {
      const risks = (body.risks as Record<string, unknown>[]).map((r) => this.plcRiskRecord(r));
      const exceptions = ((body.exceptions as Record<string, unknown>[] | undefined) ?? []).map((x) => ({
        riskId: String(x.risk_id),
        reason: String(x.reason),
        scope: String(x.scope),
        ownerId: String(x.owner_id),
        expiresAt: String(x.expires_at),
        category: x.category as "schedule" | "cost" | "scope" | "quality" | "safety" | "technical_acceptance",
      }));
      const todayIso = typeof body.today === "string" ? body.today : new Date().toISOString().slice(0, 10);
      const verdict = assessPlcGateRisks({ risks, exceptions, todayIso });
      return {
        preview_only: true,
        writes: false,
        gate_may_proceed: verdict.gateMayProceed,
        blocking_risk_ids: verdict.blockingRiskIds,
        excepted_risk_ids: verdict.exceptedRiskIds,
        overdue_response_risk_ids: verdict.overdueResponseRiskIds,
        reasons: verdict.reasons,
        rows: plcRiskDashboardRows({ risks, verdict, surface: "api", permissions: [] }),
        mirror_preview: body.mirror_preview ? (() => { const mp = body.mirror_preview as Record<string, unknown>; return {
          transitionInitiationRiskAiDraft: 'transitionInitiationRiskAiDraft' in mp ? mirrorOk(transitionInitiationRiskAiDraft(...(mp.transitionInitiationRiskAiDraft as Parameters<typeof transitionInitiationRiskAiDraft>))) : null,
          assertInitiationRiskDraftApproved: 'assertInitiationRiskDraftApproved' in mp ? mirrorOk(assertInitiationRiskDraftApproved(...(mp.assertInitiationRiskDraftApproved as Parameters<typeof assertInitiationRiskDraftApproved>))) : null,
          buildPlcRiskEvent: 'buildPlcRiskEvent' in mp ? mirrorOk(buildPlcRiskEvent(...(mp.buildPlcRiskEvent as Parameters<typeof buildPlcRiskEvent>))) : null,
          assertPlcRiskMobileDraft: 'assertPlcRiskMobileDraft' in mp ? mirrorOk(assertPlcRiskMobileDraft(...(mp.assertPlcRiskMobileDraft as Parameters<typeof assertPlcRiskMobileDraft>))) : null,
          assertPlcRiskLinkConsistent: 'assertPlcRiskLinkConsistent' in mp ? mirrorOk(assertPlcRiskLinkConsistent(...(mp.assertPlcRiskLinkConsistent as Parameters<typeof assertPlcRiskLinkConsistent>))) : null,
          bindPlcRiskToRegister: 'bindPlcRiskToRegister' in mp ? mirrorOk(bindPlcRiskToRegister(...(mp.bindPlcRiskToRegister as Parameters<typeof bindPlcRiskToRegister>))) : null,
        }; })() : null,
      };
    });
  }

  async plcRealisePreview(auth: AuthContext, body: Record<string, unknown>) {
    await this.plcDoor("realise_preview", "edit");
    return this.plcRefused(() => {
      const issue = realisePlcRisk({
        risk: this.plcRiskRecord(body.risk as Record<string, unknown>),
        issueId: String(body.issue_id),
        ownerId: String(body.owner_id),
        dueDate: String(body.due_date),
        realisedAt: String(body.realised_at),
        evidenceRef: String(body.evidence_ref),
        actorId: auth.user.id,
        actorCurrentlyAuthorised: true,
        expectedRowVersion: Number(body.expected_row_version),
      });
      return {
        preview_only: true,
        writes: false,
        issue_id: issue.issueId,
        origin_risk_id: issue.originRiskId,
        project_id: issue.projectId,
        plc_version_id: issue.plcVersionId,
        stage_id: issue.stageId,
        wbs_package_id: issue.wbsPackageId,
        title: issue.title,
        status: issue.status,
        owner_id: issue.ownerId,
        due_date: issue.dueDate,
        realised_at: issue.realisedAt,
        evidence_ref: issue.evidenceRef,
        idempotency_key: issue.idempotencyKey,
        risk_status_after: issue.riskStatusAfter,
      };
    });
  }

  async plcClosePreview(_auth: AuthContext, body: Record<string, unknown>) {
    await this.plcDoor("close_verification_preview", "edit");
    return this.plcRefused(() => {
      const i = body.issue as Record<string, unknown>;
      const closure = closePlcIssueByVerification({
        issue: {
          issueId: String(i.issue_id),
          originRiskId: String(i.origin_risk_id),
          projectId: String(i.project_id),
          plcVersionId: String(i.plc_version_id),
          stageId: String(i.stage_id),
          wbsPackageId: (i.wbs_package_id as string | null | undefined) ?? null,
          title: String(i.title),
          status: i.status as "open" | "resolved" | "closed",
          ownerId: String(i.owner_id),
          dueDate: String(i.due_date),
          realisedAt: String(i.realised_at),
          evidenceRef: String(i.evidence_ref),
          idempotencyKey: String(i.idempotency_key),
          riskStatusAfter: "realised",
        },
        resolvedBy: String(body.resolved_by),
        resolvedAt: String(body.resolved_at),
        verifiedBy: String(body.verified_by),
        verifiedAt: String(body.verified_at),
        verificationEvidenceRef: String(body.verification_evidence_ref),
        residualProbability: Number(body.residual_probability),
        residualImpact: Number(body.residual_impact),
        actorCurrentlyAuthorised: true,
      });
      return {
        preview_only: true,
        writes: false,
        issue_id: closure.issueId,
        origin_risk_id: closure.originRiskId,
        status_after: closure.statusAfter,
        resolved_by: closure.resolvedBy,
        verified_by: closure.verifiedBy,
        verified_at: closure.verifiedAt,
        verification_evidence_ref: closure.verificationEvidenceRef,
        residual_band: closure.residualBand,
        residual_risk_visible: closure.residualRiskVisible,
      };
    });
  }

  async plcAiProposal(_auth: AuthContext, body: Record<string, unknown>) {
    // Human-invoked draft builder; the stored ai_proposal_enabled
    // switch decides (off by default), and the result is draft only.
    await this.plcDoor("ai_proposal", "view");
    return this.plcRefused(() => {
      const c = body.context as Record<string, unknown>;
      const proposal = buildPlcRiskAiProposal({
        context: {
          projectId: String(c.project_id),
          plcVersionId: String(c.plc_version_id),
          stageId: String(c.stage_id),
          wbsPackageId: (c.wbs_package_id as string | null | undefined) ?? null,
        },
        title: String(body.title),
        probability: Number(body.probability),
        impact: Number(body.impact),
        sources: (body.sources as string[]) ?? [],
        requestedAction: typeof body.requested_action === "string" ? body.requested_action : undefined,
      });
      return {
        preview_only: true,
        writes: false,
        kind: proposal.kind,
        draft_only: proposal.draftOnly,
        project_id: proposal.context.projectId,
        plc_version_id: proposal.context.plcVersionId,
        stage_id: proposal.context.stageId,
        wbs_package_id: proposal.context.wbsPackageId ?? null,
        proposed_title: proposal.proposedTitle,
        proposed_probability: proposal.proposedProbability,
        proposed_impact: proposal.proposedImpact,
        proposed_band: proposal.proposedBand,
        sources: proposal.sources,
      };
    });
  }

  /** INIT-04: initiation Risk/Issue/RAID assessment + role holders.
   * Preview only; caller scope is the caller's own risks view regions
   * (membership alone grants nothing). PMO/Dashboard row + triggers are
   * projections; sending stays with centralized notifications. */
  async initiationAssessment(_auth: AuthContext, body: Record<string, unknown>) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) {
      throw new ProblemException(403, "action_forbidden", { detail: "You need view on risks for the initiation assessment." });
    }
    const stored = await this.initiationStoredSettings();
    return this.plcRefused(() => {
      // body.settings is never honoured (audit 4): the stored
      // initiation settings alone decide; the controller schema also
      // refuses a settings key outright.
      const { settings: _ignoredSettings, ...rest } = body;
      void _ignoredSettings;
      const rawPlan = (rest.plan ?? {}) as InitiationRiskPlan;
      const plan = {
        ...rawPlan,
        plc_stage_ref: rawPlan.plc_stage_ref ?? null,
        plc_gate_ref: rawPlan.plc_gate_ref ?? null,
        plan_owner_id: rawPlan.plan_owner_id ?? null,
        issue_escalation_owner_id: rawPlan.issue_escalation_owner_id ?? null,
        appetite_level: rawPlan.appetite_level ?? null,
        max_exposure: rawPlan.max_exposure ?? null,
        max_critical_risks: rawPlan.max_critical_risks ?? null,
        next_review_date: rawPlan.next_review_date ?? null,
      } as InitiationRiskPlan;
      const verdict = assessInitiationRiskPlan(plan, stored);
      const raid = assessInitiationRaid((body.raid as InitiationRaidEntry[] | undefined) ?? [],
        typeof body.today === "string" ? body.today : new Date().toISOString().slice(0, 10));
      const roles = assessInitiationRiskRoleHolders((body.role_holders as never) ?? {});
      const problems = [...verdict.problems, ...raid.problems, ...roles.problems];
      return { preview_only: true, writes: false, ready: problems.length === 0, problems,
        warnings: [...verdict.warnings, ...raid.warnings, ...roles.warnings],
        dashboard_row: { ...verdict.dashboard_row, raid: raid.dashboard_row, ready: problems.length === 0 },
        triggers: [...verdict.triggers, ...raid.triggers],
        permissions: INITIATION_RISK_PERMISSIONS,
        settings: stored,
        caller_scope: { regions: regions ?? "all" } };
    });
  }

  /** INIT-AI: governed AI draft under the caller's own permission,
   * membership and region scope. Draft only: no approve, submit, send
   * or activate door exists here; review/approve roles are named. */
  async initiationAiDraft(auth: AuthContext, body: Record<string, unknown>) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) {
      throw new ProblemException(403, "action_forbidden", { detail: "You need view on risks for an initiation AI draft." });
    }
    const stored = await this.storedPlcSettings();
    const initiation = await this.initiationStoredSettings();
    // Stored switches only (audit 4), and both govern: the PLC AI door
    // switch and the initiation AI-draft switch must each be enabled;
    // neither overrides the other being off, and body.settings /
    // body.proposed_by are never honoured.
    const aiEnabled = effectivePlcRiskDoorSettings(stored?.settings).ai_proposal_enabled
      && initiation.ai_draft_enabled;
    return this.plcRefused(() => {
      const { settings: _ignoredSettings, proposed_by: _ignoredProposer, ...rest } = body;
      void _ignoredSettings; void _ignoredProposer;
      const draft = buildInitiationRiskAiDraft({
        ...rest, proposed_by: auth.user.id,
        settings: { ai_draft_enabled: aiEnabled } } as never);
      return { preview_only: true, writes: false, draft,
        review_roles: ["pmo_controlling", "senior_user", "senior_supplier", "quality"],
        approve_roles: ["executive_sponsor", "steering_board", "senior_user", "senior_supplier"],
        forbidden_ai_actions: ["approve", "submit", "send", "activate", "commit", "close"],
        caller_scope: { user_id: auth.user.id, regions: regions ?? "all" } };
    });
  }

  async initiationRoles(_auth: AuthContext, body: Record<string, unknown>) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) {
      throw new ProblemException(403, "action_forbidden", { detail: "You need view on risks for the role matrix." });
    }
    return this.plcRefused(() => ({
      matrix: INITIATION_RISK_ROLE_MATRIX,
      holders: assessInitiationRiskRoleHolders((body.role_holders as never) ?? {}),
      verdict: body.role && body.action ? initiationRiskAuthority(body as never) : null,
    }));
  }

  /** Stored initiation settings from pmo.risk.plc.initiation (12221). */
  async initiationStoredSettings() {
    const stored = await this.storedPlcSettings();
    const settings = stored?.settings as { initiation?: unknown } | undefined;
    return effectiveInitiationRiskSettings(settings?.initiation);
  }

  /** INIT-AI persisted (12221): build under the caller's scope and the
   * stored switch, then save in the one initiation draft store.
   * Idempotent on the draft key; approval is a separate human door. */
  async initiationDraftCreate(auth: AuthContext, body: Record<string, unknown>) {
    // Creating a persisted draft is a write: risks EDIT regions are
    // required; view alone never creates (audit 5). The SQL save door
    // re-checks edit at apply time.
    await this.editRegions();
    const preview = await this.initiationAiDraft(auth, body) as unknown as { draft: Record<string, unknown> };
    const payload = { ...preview.draft, surface_link: "/pmo/risks" };
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.initiation_draft_save('risk', ${JSON.stringify(payload)}::jsonb) AS result`);
    return { preview_only: false, writes: true, draft: result,
      permissions: INITIATION_RISK_PERMISSIONS,
      caller_scope: { user_id: auth.user.id } };
  }
  async initiationDraftList(auth: AuthContext, q: Record<string, unknown>) {
    await this.requireRisksViewOrAdminSettings(auth);
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.initiation_draft_list('risk',
        ${typeof q.initiation_card_ref === "string" ? q.initiation_card_ref : null},
        ${typeof q.status === "string" ? q.status : null}) AS result`);
    return result;
  }
  async initiationDraftGet(auth: AuthContext, id: string) {
    // View (risks regions or admin.settings) before the SQL door,
    // which additionally enforces draft visibility (audit 5).
    await this.requireRisksViewOrAdminSettings(auth);
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.initiation_draft_get(${id}::uuid) AS result`);
    return result;
  }
  async initiationDraftTransition(auth: AuthContext, id: string, body: Record<string, unknown>) {
    const action = String(body.action ?? "");
    if (!["submit_review", "approve", "reject", "undo"].includes(action)) {
      throw new ProblemException(422, "validation_failed", {
        detail: "action is submit_review, approve, reject or undo.",
      });
    }
    // current_version (If-Match) is mandatory (audit 11).
    if (!Number.isInteger(body.current_version) || (body.current_version as number) < 0) {
      throw new ProblemException(428, "precondition_required", {
        detail: "current_version (If-Match) is required for a draft transition.",
      });
    }
    // Role check mirroring the SQL door (audit 5): submit needs risks
    // edit; approve/reject/undo need risks or approvals approve, or
    // the admin.settings edit break-glass.
    if (action === "submit_review") {
      await this.editRegions();
    } else if (!(await this.access.hasGrant(auth, "risks", "approve"))
        && !(await this.access.hasGrant(auth, "approvals", "approve"))
        && !(await this.access.isAdmin("admin.settings", "edit"))) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "You need approve on risks (or approvals) for this draft transition.",
      });
    }
    // Separation of duties where the draft is readable here (the SQL
    // door enforces the same at apply time): only the proposer submits
    // their own draft; reject/undo never by the proposer.
    try {
      const draft = await this.initiationDraftGet(auth, id) as { proposed_by?: unknown };
      const proposer = typeof draft?.proposed_by === "string" ? draft.proposed_by : null;
      if (proposer && action === "submit_review" && proposer !== auth.user.id) {
        throw new ProblemException(403, "action_forbidden", {
          detail: "Only the proposer submits their own draft for review.",
        });
      }
      if (proposer && (action === "reject" || action === "undo") && proposer === auth.user.id) {
        throw new ProblemException(403, "self_approval_forbidden", {
          detail: "Reject/undo must differ from the proposer.",
        });
      }
    } catch (e) {
      if (e instanceof ProblemException && e.code === "self_approval_forbidden") throw e;
      if (e instanceof ProblemException && e.getStatus() === 403
          && /Only the proposer/.test(e.opts.detail ?? "")) throw e;
      // Draft not readable through the view door: the SQL transition
      // door still enforces visibility and separation at apply time.
    }
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.initiation_draft_transition(${id}::uuid,
        ${action},
        ${body.current_version as number},
        ${typeof body.reason === "string" ? body.reason : null}) AS result`);
    return result;
  }

  // --- PLC risk writing doors + stored settings (9924, same carrier) ---
  // Preview decided in plc-risk.ts; these call the SQL writing doors,
  // which re-check actor, current risks regions, stored switch and row
  // version at apply time. AI/Ask has no writing method here.
  /** Raw stored PLC settings for internal door checks (no caller). */
  private async storedPlcSettings(): Promise<{ settings?: unknown; version?: unknown }> {
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_plc_settings_state() AS result`);
    return (result ?? {}) as { settings?: unknown; version?: unknown };
  }
  /** Stored PLC settings read: admin.settings view (audit 5). */
  async plcSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "admin.settings");
    return this.storedPlcSettings();
  }
  async savePlcSettings(auth: AuthContext, body: { settings: Record<string, unknown>; reason: string; version: number }) {
    if (!Number.isInteger(body.version) || body.version < 0) {
      throw new ProblemException(428, "precondition_required", {
        detail: "version (If-Match) is required to save PLC risk settings.",
      });
    }
    await this.access.requireAdmin("admin.settings", "edit");
    void auth;
    const bad = validatePlcRiskDoorSettings(body.settings);
    if (bad.length) throw new ProblemException(422, "validation_failed", {
      detail: `PLC risk settings refuse unknown or wrongly-typed keys: ${bad.join(", ")}` });
    // Missing keys keep their stored values (the panel sends only the
    // nine switches): merge over the current document, never over the
    // defaults, so a custom initiation is not reset by a panel save.
    // The version the caller read still guards the write in SQL.
    const current = await this.storedPlcSettings();
    const merged = mergePlcRiskDoorSettings(current?.settings, body.settings);
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.admin_set_pmo_risk_plc_settings(${JSON.stringify(merged)}::jsonb, ${body.reason}, ${body.version}) AS result`);
    return result;
  }
  async plcLinks(_auth: AuthContext, projectId: string | null) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return { items: [], exceptions: [] };
    await this.requireStoredPlcSwitch("gate_assessment_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_links_json(${projectId}, ${regions}) AS result`);
    return result;
  }
  async plcLinkSave(_auth: AuthContext, body: Record<string, unknown>, reason: string) {
    const regions = await this.editRegions();
    await this.requireStoredPlcSwitch("gate_assessment_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_link_save(${JSON.stringify(body)}::jsonb, ${regions}, ${reason}) AS result`);
    return result;
  }
  async plcRegisterBind(_auth: AuthContext, body: Record<string, unknown>, reason: string) {
    const regions = await this.editRegions();
    await this.requireStoredPlcSwitch("gate_assessment_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_register_bind(${JSON.stringify(body)}::jsonb, ${regions}, ${reason}) AS result`);
    return result;
  }
  async plcRealise(_auth: AuthContext, body: Record<string, unknown>, reason: string) {
    const regions = await this.editRegions();
    await this.requireStoredPlcSwitch("realise_preview_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_realise(${JSON.stringify(body)}::jsonb, ${regions}, ${reason}) AS result`);
    return result;
  }
  async plcClose(_auth: AuthContext, body: Record<string, unknown>, reason: string) {
    const regions = await this.editRegions();
    await this.requireStoredPlcSwitch("close_preview_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_close_by_verification(${JSON.stringify(body)}::jsonb, ${regions}, ${reason}) AS result`);
    return result;
  }
  async plcExceptionSave(_auth: AuthContext, body: Record<string, unknown>, reason: string) {
    const regions = await this.editRegions();
    await this.requireStoredPlcSwitch("gate_assessment_enabled");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.plc_risk_exception_save(${JSON.stringify(body)}::jsonb, ${regions}, ${reason}) AS result`);
    return result;
  }

  // --- Risk appetite and reserve (9924) ---
  /** Appetite settings read: admin.settings view (audit 5). */
  async appetiteSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "admin.settings");
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_appetite_settings_state() AS result`);
    return result;
  }
  async saveAppetiteSettings(auth: AuthContext, body: { settings: Record<string, unknown>; reason: string; version: number }) {
    if (!Number.isInteger(body.version) || body.version < 0) {
      throw new ProblemException(428, "precondition_required", {
        detail: "version (If-Match) is required to save appetite settings.",
      });
    }
    await this.access.requireAdmin("admin.settings", "edit");
    void auth;
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.admin_set_pmo_risk_appetite_settings(${JSON.stringify(body.settings)}::jsonb, ${body.reason}, ${body.version}) AS result`);
    return result;
  }
  /**
   * Appetite/reserve read: risks view regions or admin.settings view
   * (audit 5) — the narrower operational read; saving stays
   * admin.settings edit.
   */
  async appetite(auth: AuthContext) {
    await this.requireRisksViewOrAdminSettings(auth);
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_appetite_json() AS result`);
    return result;
  }
  async saveAppetite(auth: AuthContext, kind: string, body: { record: Record<string, unknown>; reason: string }) {
    if (!["appetite", "reserve", "reserve_draw"].includes(kind)) {
      throw new ProblemException(422, "validation_failed", {
        detail: "kind is appetite, reserve or reserve_draw.",
      });
    }
    await this.access.requireAdmin("admin.settings", "edit");
    void auth;
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_appetite_save(${kind}, ${JSON.stringify(body.record)}::jsonb, ${body.reason}) AS result`);
    return result;
  }
  async appetiteCheck(auth: AuthContext, q: Record<string, unknown>) {
    await this.requireRisksViewOrAdminSettings(auth);
    const bad = (detail: string) => new ProblemException(422, "validation_failed", { detail });
    const scopeKind = q.scope_kind ?? "project";
    if (!["organization", "portfolio", "programme", "project"].includes(scopeKind as string)) {
      throw bad("scope_kind is organization, portfolio, programme or project.");
    }
    if (typeof q.scope_ref !== "string" || !q.scope_ref.trim() || q.scope_ref.length > 80) {
      throw bad("scope_ref is required (1-80 characters).");
    }
    const amount = (v: unknown, field: string): number | null => {
      if (v === undefined || v === null || v === "") return null;
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
      if (!Number.isFinite(n) || n < 0) throw bad(`${field} must be a number >= 0.`);
      return n;
    };
    const exposure = amount(q.exposure_amount, "exposure_amount");
    let critical: number | null = null;
    if (q.critical_risks !== undefined && q.critical_risks !== null && q.critical_risks !== "") {
      const n = amount(q.critical_risks, "critical_risks");
      if (n === null || !Number.isInteger(n)) throw bad("critical_risks must be an integer >= 0.");
      critical = n;
    }
    let risks: unknown = q.risks ?? [];
    if (typeof risks === "string") {
      try { risks = JSON.parse(risks); } catch { throw bad("risks must be a JSON array."); }
    }
    if (!Array.isArray(risks) || risks.length > 500) throw bad("risks must be an array of at most 500 entries.");
    const cleanRisks = risks.map((r, i) => {
      if (!r || typeof r !== "object" || Array.isArray(r)) throw bad(`risks[${i}] must be an object.`);
      const row = r as Record<string, unknown>;
      const keys = Object.keys(row);
      if (keys.some((k) => k !== "probability_pct" && k !== "impact_amount")) {
        throw bad(`risks[${i}] carries only probability_pct and impact_amount.`);
      }
      const pct = amount(row.probability_pct, `risks[${i}].probability_pct`);
      const impact = amount(row.impact_amount, `risks[${i}].impact_amount`);
      if (pct === null || pct > 100) throw bad(`risks[${i}].probability_pct must be 0-100.`);
      if (impact === null) throw bad(`risks[${i}].impact_amount is required.`);
      return { probability_pct: pct, impact_amount: impact };
    });
    const result = await this.door.rawDoorResult<unknown>(Prisma.sql`
      SELECT public.pmo_risk_appetite_check(${scopeKind as string}, ${q.scope_ref},
        ${exposure}, ${critical}, ${JSON.stringify(cleanRisks)}::jsonb) AS result`);
    return result;
  }

}
