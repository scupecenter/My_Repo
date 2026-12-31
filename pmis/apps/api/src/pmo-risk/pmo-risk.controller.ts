import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { PmoRiskService } from "./pmo-risk.service";
import { parse } from "../common/zod";
import { RESPONSE_STATUSES, RESPONSE_STRATEGIES } from "./pmo-risk.rules";

// PMO-05 (0.15.9905): cross-project risk response, aggregation and
// exposure trend. Contract 0.15.9905, migration 9794.
//
// Routes (JWT; the response update lives at /pmo/risk-responses, not under
// /pmo/risks, so the contract has no ambiguous pair with
// /pmo/risks/{risk_id}/responses):
//   GET    /pmo/risks/aggregation            portfolio roll-up
//   GET    /pmo/risks/exposure-trend         weekly exposure series
//   GET    /pmo/risks/{risk_id}/responses    responses of one risk
//   POST   /pmo/risks/{risk_id}/responses    create a response (201)
//   PATCH  /pmo/risk-responses/{response_id} update a response (If-Match via row_version)
//   POST   /pmo/risks/exposure-snapshots    freeze today's exposure (201)
//   GET    /pmo/risks/settings              effective pmo.risk settings + pmo.type
//   PUT    /pmo/risks/settings              save pmo.risk settings (admin.settings, reason)
// Reads use the caller's risks view regions; response writes use risks
// edit; settings use admin.settings. A caller with no regions gets
// { available: false } on the reads instead of an error.
//
// PLC risk doors (carrier #3869, plc-risk.ts + plc-risk-doors.ts):
// preview/read only, they write nothing; the writing SQL doors follow
// in this carrier behind the same checks. AI/Ask is proposal + diff +
// draft only, external data is read-only, and no door writes outside
// the system in the first release.
//   POST   /pmo/risks/plc/gate-assessment   gate verdict preview (view)
//   POST   /pmo/risks/plc/realise-preview   realised-risk issue preview (edit)
//   POST   /pmo/risks/plc/close-preview     closure-by-verification preview (edit)
//   POST   /pmo/risks/plc/ai-proposal       AI/Ask draft proposal (view)
// Writing doors + stored settings (9924, same carrier; SQL re-checks
// actor, current regions, stored switch and row version at apply):
//   GET    /pmo/risks/plc/settings          stored PLC door settings
//   PUT    /pmo/risks/plc/settings          save them (admin.settings, reason)
//   GET    /pmo/risks/plc/links             stored PLC risk links + exceptions
//   POST   /pmo/risks/plc/links             save a PLC risk link (edit, reason)
//   POST   /pmo/risks/plc/register-bind     bind link to Risks register record (edit, reason)
//   POST   /pmo/risks/plc/realise           realised risk -> issue (edit, reason)
//   POST   /pmo/risks/plc/close             close by verification (edit, reason)
//   POST   /pmo/risks/plc/exceptions        gate exception (edit, reason)
// Every route carries @Auth; settings/appetite reads need
// admin.settings view (appetite data: risks view or admin.settings),
// writing doors need risks edit, and row_version / version /
// current_version (If-Match) are mandatory where a record is updated.

const uuid = z.string().uuid();

const aggregationQuery = z.object({
  portfolio_id: uuid.optional(),
  site_id: uuid.optional(),
  top: z.coerce.number().int().min(1).max(25).optional(),
}).strict();

const trendQuery = z.object({
  portfolio_id: uuid.optional(),
  site_id: uuid.optional(),
  weeks: z.coerce.number().int().min(4).max(52).optional(),
}).strict();

const responseCreateBody = z.object({
  strategy: z.enum(RESPONSE_STRATEGIES),
  status: z.enum(RESPONSE_STATUSES).optional(),
  owner: z.string().trim().max(200).optional().nullable(),
  due_date: z.string().date().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  portfolio_id: uuid.optional().nullable(),
  site_id: uuid.optional().nullable(),
}).strict();

const responsePatchBody = z
  .object({
    strategy: z.enum(RESPONSE_STRATEGIES).optional(),
    status: z.enum(RESPONSE_STATUSES).optional(),
    owner: z.string().trim().max(200).optional().nullable(),
    due_date: z.string().date().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    // row_version (If-Match) is mandatory (audit 11).
    row_version: z.number().int().positive(),
  })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "row_version"), { message: "Nothing to update." });

const snapshotBody = z.object({
  scope: z.enum(["portfolio", "site"]),
  site_id: uuid.optional().nullable(),
  portfolio_id: uuid.optional().nullable(),
}).strict();

const settingsSaveBody = z.object({
  settings: z
    .object({
      trend_weeks: z.number().int().min(4).max(52).optional(),
      snapshot_weekday: z.number().int().min(0).max(6).optional(),
      top_risks: z.number().int().min(1).max(25).optional(),
      include_closed: z.boolean().optional(),
    })
    .strict(),
  reason: z.string().trim().min(3).max(1000),
  version: z.number().int().min(0), // mandatory If-Match (audit 11)
}).strict();


const plcRiskResponseBody = z.object({
  strategy: z.enum(RESPONSE_STRATEGIES),
  status: z.enum(RESPONSE_STATUSES),
  owner_id: z.string().trim().min(1).max(200),
  due_date: z.string().date(),
}).strict();

const plcRiskBody = z.object({
  risk_id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(500),
  project_id: z.string().trim().min(1).max(200),
  plc_version_id: z.string().trim().min(1).max(200),
  stage_id: z.string().trim().min(1).max(200),
  wbs_package_id: z.string().trim().min(1).max(200).optional().nullable(),
  probability: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  status: z.enum(["open", "realised", "closed"]),
  owner_id: z.string().trim().min(1).max(200),
  row_version: z.number().int().positive(),
  content_version: z.number().int().positive(),
  realised_issue_id: z.string().trim().min(1).max(200).optional().nullable(),
  responses: z.array(plcRiskResponseBody).max(100).optional(),
}).strict();

const plcGateAssessmentBody = z.object({
  risks: z.array(plcRiskBody).max(200),
  exceptions: z.array(z.object({
    risk_id: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(3).max(1000),
    scope: z.string().trim().min(1).max(500),
    owner_id: z.string().trim().min(1).max(200),
    expires_at: z.string().date(),
    category: z.enum(["schedule", "cost", "scope", "quality", "safety", "technical_acceptance"]),
  }).strict()).max(200).optional(),
  today: z.string().date().optional(),
}).strict();

const plcRealisePreviewBody = z.object({
  risk: plcRiskBody,
  issue_id: z.string().trim().min(1).max(200),
  owner_id: z.string().trim().min(1).max(200),
  due_date: z.string().date(),
  realised_at: z.string().date(),
  evidence_ref: z.string().trim().min(1).max(500),
  expected_row_version: z.number().int().positive(),
}).strict();

const plcClosePreviewBody = z.object({
  issue: z.object({
    issue_id: z.string().trim().min(1).max(200),
    origin_risk_id: z.string().trim().min(1).max(200),
    project_id: z.string().trim().min(1).max(200),
    plc_version_id: z.string().trim().min(1).max(200),
    stage_id: z.string().trim().min(1).max(200),
    wbs_package_id: z.string().trim().min(1).max(200).optional().nullable(),
    title: z.string().trim().min(1).max(500),
    status: z.enum(["open", "resolved", "closed"]),
    owner_id: z.string().trim().min(1).max(200),
    due_date: z.string().date(),
    realised_at: z.string().date(),
    evidence_ref: z.string().trim().min(1).max(500),
    idempotency_key: z.string().trim().min(1).max(500),
    risk_status_after: z.literal("realised"),
  }).strict(),
  resolved_by: z.string().trim().min(1).max(200),
  resolved_at: z.string().date(),
  verified_by: z.string().trim().min(1).max(200),
  verified_at: z.string().date(),
  verification_evidence_ref: z.string().trim().min(1).max(500),
  residual_probability: z.number().int().min(1).max(5),
  residual_impact: z.number().int().min(1).max(5),
}).strict();

const plcAiProposalBody = z.object({
  context: z.object({
    project_id: z.string().trim().min(1).max(200),
    plc_version_id: z.string().trim().min(1).max(200),
    stage_id: z.string().trim().min(1).max(200),
    wbs_package_id: z.string().trim().min(1).max(200).optional().nullable(),
  }).strict(),
  title: z.string().trim().min(1).max(500),
  probability: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  sources: z.array(z.string().trim().min(1).max(500)).max(50),
  requested_action: z.string().trim().min(1).max(100).optional(),
}).strict();

const reason = z.string().trim().min(3).max(1000);
const ref = z.string().trim().min(1).max(200);
const optRef = ref.optional().nullable();
const amount = z.number().finite().min(0);

/* --- Strict per-endpoint schemas (audit 12): no z.record(unknown)
 * body reaches the service; every record names its fields, types and
 * ranges, inferred from the service/rules/SQL usage. Value maps that
 * are genuinely open (draft current/proposed) are typed JSON only. --- */
const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string().max(2000), z.number().finite(), z.boolean(), z.null(),
    z.array(jsonValue).max(200),
    z.record(z.string().max(200), jsonValue),
  ]));
const jsonRecord = z.record(z.string().max(200), jsonValue)
  .refine((o) => Object.keys(o).length <= 100, { message: "At most 100 fields." });

const initiationSettingsBody = z.object({
  enabled: z.boolean().optional(),
  plan_required: z.boolean().optional(),
  min_top_risks: z.number().int().min(0).max(50).optional(),
  require_within_appetite: z.boolean().optional(),
  require_response_for_high: z.boolean().optional(),
  review_cadence_days: z.number().int().min(1).max(365).optional(),
  ai_draft_enabled: z.boolean().optional(),
  notify_on_blocked: z.boolean().optional(),
}).strict();

const plcSettingsSaveBody = z.object({
  settings: z.object({
    gate_assessment_enabled: z.boolean().optional(),
    realise_preview_enabled: z.boolean().optional(),
    close_preview_enabled: z.boolean().optional(),
    ai_proposal_enabled: z.boolean().optional(),
    external_read_enabled: z.boolean().optional(),
    export_enabled: z.boolean().optional(),
    sensitive_export_enabled: z.boolean().optional(),
    mobile_draft_enabled: z.boolean().optional(),
    notification_emit_enabled: z.boolean().optional(),
    initiation: initiationSettingsBody.optional(),
  }).strict(),
  reason,
  version: z.number().int().min(0), // mandatory If-Match (audit 11)
}).strict();

const appetiteSettingsSaveBody = z.object({
  settings: z.object({
    enabled: z.boolean(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    appetite_statement: z.string().max(2000).optional(),
    max_exposure_amount: amount.optional(),
    max_single_risk_amount: amount.optional(),
    max_critical_risks: z.number().int().min(0).optional(),
    reserve_method: z.enum(["expected_monetary_value"]).optional(),
    contingency_pct: z.number().finite().min(0).max(100).optional(),
    management_reserve_pct: z.number().finite().min(0).max(100).optional(),
    review_cadence_days: z.number().int().min(1).max(365).optional(),
  }).strict(),
  reason,
  version: z.number().int().min(0), // mandatory If-Match (audit 11)
}).strict();

const roleHoldersBody = z.object({
  users_admin: optRef, steering_board: optRef, executive_sponsor: optRef,
  pmo_controlling: optRef, project_manager: optRef, senior_user: optRef,
  senior_supplier: optRef, assurance: optRef, engineer: optRef, quality: optRef,
  finance: optRef, acceptance: optRef, operations: optRef, contractor: optRef,
  team_member: optRef,
}).strict();

const initiationAssessmentBody = z.object({
  // No settings key: stored initiation settings alone decide (audit 4).
  plan: z.object({
    project_ref: ref,
    initiation_card_ref: ref,
    plc_stage_ref: optRef,
    plc_gate_ref: optRef,
    plan_owner_id: optRef,
    issue_escalation_owner_id: optRef,
    appetite_level: z.enum(["averse", "minimal", "cautious", "moderate", "open", "hungry"])
      .optional().nullable(),
    max_exposure: amount.optional().nullable(),
    max_critical_risks: z.number().int().min(0).optional().nullable(),
    reserve_remaining: amount,
    exposure: amount,
    top_risks: z.array(z.object({
      ref, title: z.string().trim().min(1).max(500),
      probability: z.number().int().min(1).max(5),
      impact: z.number().int().min(1).max(5),
      owner_id: optRef, response_strategy: optRef, response_owner_id: optRef,
      response_due_date: z.string().date().optional().nullable(),
      probability_pct: z.number().finite().min(0).max(100).optional(),
      impact_amount: amount.optional(),
    }).strict()).max(200),
    next_review_date: z.string().date().optional().nullable(),
  }).strict(),
  raid: z.array(z.object({
    kind: z.enum(["risk", "issue", "assumption", "constraint", "dependency"]),
    ref, title: z.string().trim().min(1).max(500),
    owner_id: optRef,
    review_date: z.string().date().optional().nullable(),
    status: z.enum(["open", "confirmed", "invalidated", "materialised", "closed"]),
    external: z.boolean().optional(), confirmed: z.boolean().optional(),
    due_date: z.string().date().optional().nullable(), linked_ref: optRef,
  }).strict()).max(500).optional(),
  role_holders: roleHoldersBody.optional(),
  today: z.string().date().optional(),
}).strict();

const initiationAiDraftBody = z.object({
  // No settings/proposed_by keys: stored switches and the caller decide.
  target_place: ref, target_ref: ref, initiation_card_ref: ref, project_ref: ref,
  plc_stage_ref: optRef, plc_gate_ref: optRef,
  current: jsonRecord, proposed: jsonRecord,
  attributes: jsonRecord.optional(),
  relations: z.record(z.string().max(200), z.array(ref).max(200)).optional(),
  owner_id: optRef,
  dates: z.record(z.string().max(200), z.string().max(100).nullable()).optional(),
  dependencies: z.array(ref).max(200).optional(),
  evidence_refs: z.array(z.string().trim().min(1).max(500)).max(200).optional(),
  sources: z.record(z.string().max(200), z.string().trim().min(1).max(500)),
  base_version: z.number().int().min(0),
}).strict();

const initiationDraftListQuery = z.object({
  initiation_card_ref: ref.optional(),
  status: z.enum(["draft", "in_review", "approved", "rejected", "undone"]).optional(),
}).strict();

const initiationDraftTransitionBody = z.object({
  action: z.enum(["submit_review", "approve", "reject", "undo"]),
  current_version: z.number().int().min(0), // mandatory If-Match (audit 11)
  reason: z.string().trim().max(1000).optional(),
}).strict();

const initiationRolesBody = z.object({
  role_holders: roleHoldersBody.optional(),
  role: z.enum(["users_admin", "steering_board", "executive_sponsor", "pmo_controlling",
    "project_manager", "senior_user", "senior_supplier", "assurance", "engineer", "quality",
    "finance", "acceptance", "operations", "contractor", "team_member"]).optional(),
  action: z.enum(["manage_users", "approve_initiation", "set_tolerance", "exceed_tolerance",
    "accept_benefits", "accept_deliverable", "assure", "assign_work_package", "commit_resource",
    "approve_quality", "close_ncr", "release_finance", "accept_operations", "deliver_work",
    "override_decision", "review_draft", "approve_draft", "waive_qualification"]).optional(),
  within_stage_tolerance: z.boolean().optional(),
  actor_id: optRef, owner_id: optRef, proposer_id: optRef,
}).strict().refine((b) => (b.role === undefined) === (b.action === undefined),
  { message: "role and action come together." });

/* PLC writing-door records, one strict schema per door. Link save is
 * create-or-update, so expected_row_version is optional there (the SQL
 * door requires it when the link exists); every other door that acts
 * on an existing link requires it (audit 11). */
const plcLinkRecord = z.object({
  risk_id: ref, title: z.string().trim().min(1).max(500),
  project_id: ref, plc_version_id: ref, stage_id: ref, wbs_package_id: optRef,
  probability: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  owner_id: ref,
  region_id: z.number().int().positive().optional(),
  expected_row_version: z.number().int().positive().optional(),
}).strict();
const plcRegisterBindRecord = z.object({
  risk_id: ref, register_record_id: uuid,
  expected_row_version: z.number().int().positive(),
}).strict();
const plcRealiseRecord = z.object({
  risk_id: ref, issue_id: ref, owner_id: ref,
  due_date: z.string().date(), realised_at: z.string().date(),
  evidence_ref: z.string().trim().min(1).max(500),
  expected_row_version: z.number().int().positive(),
}).strict();
const plcCloseRecord = z.object({
  risk_id: ref,
  issue_status: z.literal("resolved").optional(),
  resolved_by: ref, resolved_at: z.string().date(),
  verified_by: ref, verified_at: z.string().date(),
  verification_evidence_ref: z.string().trim().min(1).max(500),
  residual_probability: z.number().int().min(1).max(5),
  residual_impact: z.number().int().min(1).max(5),
  expected_row_version: z.number().int().positive(),
}).strict();
const plcExceptionRecord = z.object({
  risk_id: ref, reason, scope: z.string().trim().min(1).max(500),
  owner_id: ref, expires_at: z.string().date(),
  // Safety / technical acceptance are never excepted.
  category: z.enum(["schedule", "cost", "scope", "quality"]),
}).strict();
const plcLinkWriteBody = z.object({ record: plcLinkRecord, reason }).strict();
const plcRegisterBindWriteBody = z.object({ record: plcRegisterBindRecord, reason }).strict();
const plcRealiseWriteBody = z.object({ record: plcRealiseRecord, reason }).strict();
const plcCloseWriteBody = z.object({ record: plcCloseRecord, reason }).strict();
const plcExceptionWriteBody = z.object({ record: plcExceptionRecord, reason }).strict();

/* Appetite/reserve records, one strict schema per kind. */
const appetiteRecord = z.object({
  scope_kind: z.enum(["organization", "portfolio", "programme", "project"]),
  scope_ref: z.string().trim().min(1).max(80),
  category: z.enum(["overall", "financial", "schedule", "safety", "quality",
    "compliance", "reputation"]).optional(),
  appetite_level: z.enum(["averse", "minimal", "cautious", "moderate", "open", "hungry"]).optional(),
  statement_en: z.string().max(2000).optional().nullable(),
  statement_ar: z.string().max(2000).optional().nullable(),
  max_exposure_amount: amount.optional().nullable(),
  max_single_risk_amount: amount.optional().nullable(),
  max_critical_risks: z.number().int().min(0).optional().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  approved_by: uuid.optional().nullable(),
  approved_at: z.string().datetime({ offset: true }).optional().nullable(),
  review_date: z.string().date().optional().nullable(),
}).strict();
const reserveRecord = z.object({
  scope_kind: z.enum(["portfolio", "programme", "project"]),
  scope_ref: z.string().trim().min(1).max(80),
  reserve_kind: z.enum(["contingency", "management"]),
  basis_amount: amount.optional(),
  reserve_pct: amount.optional().nullable(),
  allocated_amount: amount.optional().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  owner_id: uuid.optional().nullable(),
  status: z.enum(["open", "closed", "released"]).optional(),
}).strict();
const reserveDrawRecord = z.object({
  scope_kind: z.enum(["portfolio", "programme", "project"]),
  scope_ref: z.string().trim().min(1).max(80),
  reserve_kind: z.enum(["contingency", "management"]),
  amount: z.number().finite().positive(),
  risk_ref: z.string().trim().min(1).max(200).optional().nullable(),
}).strict();
const appetiteCheckQuery = z.object({
  scope_kind: z.enum(["organization", "portfolio", "programme", "project"]).optional(),
  scope_ref: z.string().trim().min(1).max(80),
  exposure_amount: z.coerce.number().finite().min(0).optional(),
  critical_risks: z.coerce.number().int().min(0).optional(),
  risks: z.string().max(10000).optional(), // JSON array, parsed safely in the service
}).strict();

@Controller("pmo/risks")
export class PmoRiskController {
  constructor(private readonly service: PmoRiskService) {}

  @Get("aggregation")
  async aggregation(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const q = parse(aggregationQuery, raw);
    return this.service.aggregation(
      auth,
      q.portfolio_id ?? null,
      q.site_id ?? null,
      q.top ?? null, // null: the stored pmo.risk top_risks setting decides
    );
  }

  @Get("exposure-trend")
  async exposureTrend(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const q = parse(trendQuery, raw);
    return this.service.exposureTrend(
      auth,
      q.portfolio_id ?? null,
      q.site_id ?? null,
      q.weeks ?? null, // null: the stored pmo.risk trend_weeks setting decides
    );
  }

  @Get("settings")
  async settings(@Auth() auth: AuthContext) {
    return this.service.settings(auth);
  }

  @Put("settings")
  async saveSettings(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(settingsSaveBody, raw);
    return this.service.saveSettings(auth, b);
  }

  @Get(":riskId/responses")
  async responses(@Auth() auth: AuthContext, @Param("riskId") riskId: string) {
    return this.service.responses(auth, parse(uuid, riskId));
  }

  @Post(":riskId/responses")
  async createResponse(
    @Auth() auth: AuthContext,
    @Param("riskId") riskId: string,
    @Body() raw: unknown,
  ) {
    const b = parse(responseCreateBody, raw);
    return this.service.createResponse(auth, parse(uuid, riskId), b);
  }

  @Post("exposure-snapshots")
  async captureSnapshot(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(snapshotBody, raw);
    return this.service.captureSnapshot(auth, b);
  }


  // --- PLC risk doors: preview/read only, no write in this wave ---
  @Post("plc/gate-assessment")
  async plcGateAssessment(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.plcGateAssessment(auth, parse(plcGateAssessmentBody, raw));
  }

  @Post("plc/realise-preview")
  async plcRealisePreview(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.plcRealisePreview(auth, parse(plcRealisePreviewBody, raw));
  }

  @Post("plc/close-preview")
  async plcClosePreview(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.plcClosePreview(auth, parse(plcClosePreviewBody, raw));
  }

  @Post("plc/ai-proposal")
  async plcAiProposal(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.plcAiProposal(auth, parse(plcAiProposalBody, raw));
  }

  // --- PLC risk writing doors + stored settings (9924) ---
  @Post("plc/initiation-assessment")
  async plcInitiationAssessment(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.initiationAssessment(auth, parse(initiationAssessmentBody, raw));
  }

  @Post("plc/initiation-ai-draft")
  async plcInitiationAiDraft(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.initiationAiDraft(auth, parse(initiationAiDraftBody, raw));
  }

  @Post("plc/initiation-ai-drafts")
  async plcInitiationDraftCreate(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.initiationDraftCreate(auth, parse(initiationAiDraftBody, raw));
  }

  @Get("plc/initiation-ai-drafts")
  async plcInitiationDraftList(@Auth() auth: AuthContext, @Query() raw: unknown) {
    return this.service.initiationDraftList(auth, parse(initiationDraftListQuery, raw ?? {}));
  }

  @Get("plc/initiation-ai-drafts/:id")
  async plcInitiationDraftGet(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.service.initiationDraftGet(auth, parse(uuid, id));
  }

  @Post("plc/initiation-ai-drafts/:id/transition")
  async plcInitiationDraftTransition(@Auth() auth: AuthContext, @Param("id") id: string, @Body() raw: unknown) {
    const b = parse(initiationDraftTransitionBody, raw);
    return this.service.initiationDraftTransition(auth, parse(uuid, id), b);
  }

  @Post("plc/roles")
  async plcRoles(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.initiationRoles(auth, parse(initiationRolesBody, raw ?? {}));
  }

  @Get("plc/settings")
  async plcSettings(@Auth() auth: AuthContext) { return this.service.plcSettings(auth); }

  @Put("plc/settings")
  async savePlcSettings(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcSettingsSaveBody, raw);
    return this.service.savePlcSettings(auth, b);
  }

  @Get("plc/links")
  async plcLinks(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const q = parse(z.object({ project_id: ref.optional() }).strict(), raw);
    return this.service.plcLinks(auth, q.project_id ?? null);
  }

  @Post("plc/links")
  async plcLinkSave(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcLinkWriteBody, raw);
    return this.service.plcLinkSave(auth, b.record, b.reason);
  }

  @Post("plc/register-bind")
  async plcRegisterBind(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcRegisterBindWriteBody, raw);
    return this.service.plcRegisterBind(auth, b.record, b.reason);
  }

  @Post("plc/realise")
  async plcRealise(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcRealiseWriteBody, raw);
    return this.service.plcRealise(auth, b.record, b.reason);
  }

  @Post("plc/close")
  async plcClose(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcCloseWriteBody, raw);
    return this.service.plcClose(auth, b.record, b.reason);
  }

  @Post("plc/exceptions")
  async plcExceptionSave(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(plcExceptionWriteBody, raw);
    return this.service.plcExceptionSave(auth, b.record, b.reason);
  }

  // --- Risk appetite and reserve (9924) ---
  @Get("appetite/settings")
  async appetiteSettings(@Auth() auth: AuthContext) { return this.service.appetiteSettings(auth); }

  @Put("appetite/settings")
  async saveAppetiteSettings(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(appetiteSettingsSaveBody, raw);
    return this.service.saveAppetiteSettings(auth, b);
  }

  @Get("appetite")
  async appetite(@Auth() auth: AuthContext) { return this.service.appetite(auth); }

  @Get("appetite/check")
  async appetiteCheck(@Auth() auth: AuthContext, @Query() raw: unknown) {
    return this.service.appetiteCheck(auth, parse(appetiteCheckQuery, raw));
  }

}

/** The appetite save lives at /pmo/risk-appetite/{kind}, not under /pmo/risks: /pmo/risks/appetite/{kind} would be ambiguous with
 * /pmo/risks/{risk_id}/responses in the contract (the risk-responses precedent below). */
@Controller("pmo/risk-appetite")
export class PmoRiskAppetiteController {
  constructor(private readonly service: PmoRiskService) {}

  @Post(":kind")
  async saveAppetite(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() raw: unknown) {
    const k = parse(z.enum(["appetite", "reserve", "reserve_draw"]), kind);
    const record = k === "appetite" ? appetiteRecord
      : k === "reserve" ? reserveRecord : reserveDrawRecord;
    const b = parse(z.object({ record, reason }).strict(), raw);
    return this.service.saveAppetite(auth, k, b);
  }
}

/** The response update lives at /pmo/risk-responses, not under /pmo/risks: a method path is relative to its controller prefix, so a second
 * controller carries it (a leading slash on the method path does not make it absolute). */
@Controller("pmo/risk-responses")
export class PmoRiskResponseController {
  constructor(private readonly service: PmoRiskService) {}

  @Patch(":responseId")
  async updateResponse(
    @Auth() auth: AuthContext,
    @Param("responseId") responseId: string,
    @Body() raw: unknown,
  ) {
    const b = parse(responsePatchBody, raw);
    return this.service.updateResponse(auth, parse(uuid, responseId), b);
  }
}

/** FEAT-22: business continuity at /continuity (register engine doors). */
@Controller("continuity")
export class ContinuityController {
  constructor(private readonly service: PmoRiskService) {}
  @Get("dashboard")
  async dashboard(@Auth() auth: AuthContext,
    @Query("service") service?: string, @Query("site_id") siteId?: string) {
    return this.service.continuityDashboard(auth, service, siteId);
  }
  @Post("plans") @HttpCode(200)
  async plan(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.continuitySave(auth, "plans", raw);
  }
  @Post("plans/:id/activate") @HttpCode(200)
  async activate(@Auth() auth: AuthContext, @Param("id") id: string,
    @Body() raw: unknown) { return this.service.continuityActivate(auth, id, raw); }
  @Post("exercises") @HttpCode(200)
  async exercise(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.continuitySave(auth, "exercises", raw);
  }
  @Post("restore-drills") @HttpCode(200)
  async restoreDrill(@Auth() auth: AuthContext, @Body() raw: unknown) {
    return this.service.continuitySave(auth, "restore-drills", raw);
  }
}
