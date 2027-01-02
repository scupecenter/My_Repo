import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { DbDoorService } from "../platform/db-door";
import { parseDocumentRef } from "../engines/document-esign";
import {
  DECISION_OUTCOMES, EVIDENCE_KINDS, MEMBER_ROLES, RESPONSE_KINDS, SUBMISSION_KINDS, VOTE_CHOICES,
  actionEscalation, completenessDeficiencies, connectBridgeErrors, decisionAlertPayload,
  conditionTaskKeys, decisionFingerprint, delegationCalc, effectKey, initialStage, loosenedKeys,
  minutesEvidenceEffect, minutesFingerprint, nextStage, outcomeBinding, parseDecisionReference,
  resolveSteeringSettings, resolveSteeringSettingsWithSources,
  responseActivates, selfApprovalError, tallyVotes, undecidedAction, verifyEventChain,
  verifyEvidencePack, voteEligibility, voteWithoutMeeting, votingBlockedError,
  bridgeMeetingParticipants, type EvidenceItem, type Member,
} from "./steering-committee.rules";
import {
  ALL_MEMBER_ROLES, PROJECT_BOARD_COPILOT_TEMPLATE, PROJECT_BOARD_DEFAULTS,
  PROJECT_BOARD_EVENTS, PROJECT_BOARD_ZERO_CODE_TEMPLATE, boardEscalation,
  boardEventDedupeKey, boardEventEchoSuppressed, boardParentCycle, boardScopeErrors, boardSeatErrors,
  commandCenterBadge, suggestSeatCandidates, type BoardCommittee,
  type ProjectBoardSettings,
} from "./project-board.rules";

type Row = Record<string, unknown>;
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const rowOf = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? v as Row : {});
const strOf = (v: unknown): string => (typeof v === "string" ? v : "");

const uuid = z.string().uuid();
const reason = z.string().trim().min(3).max(1000);
const sha256 = z.string().regex(/^[0-9a-fA-F]{64}$/);
const evidence = z.object({
  kind: z.enum(EVIDENCE_KINDS), ref: z.string().trim().min(1).max(500),
  version_label: z.string().trim().min(1).max(80), sha256: sha256.optional(),
  // When the document text is supplied the fingerprint is computed server-side
  // in the SQL door; a client-sent sha256 is then ignored, never trusted.
  content_text: z.string().max(200000).optional(),
  title: z.string().trim().max(300).default(""),
}).strict().refine((e) => e.sha256 || e.content_text, { message: "evidence needs a fingerprint or document text" });
const member = z.object({
  user_id: uuid, role: z.enum(ALL_MEMBER_ROLES),
  status: z.enum(["active", "suspended", "ended"]).default("active"),
  term_start: z.string().date().optional(), term_end: z.string().date().nullable().optional(),
  alternate_user_id: uuid.nullable().optional(),
  alternate_max_amount: z.number().nonnegative().nullable().optional(),
  delegate_user_id: uuid.nullable().optional(),
  delegate_from: z.string().date().nullable().optional(), delegate_to: z.string().date().nullable().optional(),
  delegate_max_amount: z.number().nonnegative().nullable().optional(),
  delegate_kinds: z.array(z.enum(SUBMISSION_KINDS)).max(20).optional(),
  delegation_revoked_at: z.string().datetime().nullable().optional(),
  coi_declared_at: z.string().datetime().nullable().optional(),
  coi_note: z.string().trim().max(1000).nullable().optional(),
}).strict();
const committeeBody = z.object({
  reason, code: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/),
  name_en: z.string().trim().min(1).max(200), name_ar: z.string().trim().max(200).nullable().optional(),
  scope_kind: z.enum(["global", "project", "party", "portfolio"]).default("global"),
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  portfolio_id: uuid.nullable().optional(),
  project_id: uuid.nullable().optional(),
  parent_committee_id: uuid.nullable().optional(),
  enabled: z.boolean().default(true), members: z.array(member).min(1).max(200),
}).strict();
const channelList = z.array(z.enum(["in_app", "email", "sms", "whatsapp", "telegram", "web_push", "webhook", "chat"])).max(8);
const configShape = z.object({
  // Resolved settings echo the global version stamp back from the screen;
  // accepted here and stripped in saveSettings, never stored as a setting.
  version: z.number().int().optional(),
  enabled: z.boolean().optional(), quorum_pct: z.number().min(1).max(100).optional(),
  quorum_min: z.number().int().min(1).max(100).optional(),
  require_chair_for_quorum: z.boolean().optional(), sponsor_votes: z.boolean().optional(),
  secretary_votes: z.boolean().optional(), require_pmo_review: z.boolean().optional(),
  require_sponsor_review: z.boolean().optional(), require_coi_declaration: z.boolean().optional(),
  allow_delegation: z.boolean().optional(), allow_alternate: z.boolean().optional(),
  veto_enabled: z.boolean().optional(),
  veto_roles: z.array(z.enum(MEMBER_ROLES)).max(7).optional(),
  veto_delegable: z.boolean().optional(), veto_requires_note: z.boolean().optional(),
  veto_override_pct: z.number().min(51).max(100).nullable().optional(),
  decision_due_days: z.number().int().min(1).max(365).optional(),
  voting_deadline_days: z.number().int().min(1).max(365).optional(),
  ack_deadline_days: z.number().int().min(1).max(90).optional(),
  condition_due_days: z.number().int().min(1).max(1095).optional(),
  reminder_days_before: z.number().int().min(0).max(90).optional(),
  escalate_after_days: z.number().int().min(0).max(90).optional(),
  membership_warn_days: z.number().int().min(0).max(365).optional(),
  sign_decision: z.boolean().optional(), sign_minutes: z.boolean().optional(),
  meeting_mode: z.enum(["async", "virtual", "hybrid", "physical"]).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  assurance_floor: z.number().int().min(0).max(3).optional(),
  chair_weight: z.number().min(1).max(10).optional(),
  tie_break: z.enum(["none", "chair"]).optional(),
  vice_chair_can_decide: z.boolean().optional(),
  prevent_self_approval: z.boolean().optional(),
  coi_structural_block: z.boolean().optional(),
  nonbinding_requires_quorum: z.boolean().optional(),
  nonbinding_min_represented: z.number().int().min(1).max(100).optional(),
  on_undecided: z.enum(["re_present", "escalate", "close_undecided"]).optional(),
  max_voting_rounds: z.number().int().min(1).max(20).optional(),
  require_evidence_acceptance: z.boolean().optional(),
  baseline_effect_required: z.boolean().optional(),
  effect_max_attempts: z.number().int().min(1).max(50).optional(),
  effect_retry_minutes: z.number().int().min(1).max(10080).optional(),
  condition_task_def_id: uuid.nullable().optional(),
  condition_task_def_code: z.string().trim().max(80).nullable().optional(),
  delegation: z.object({
    pmo_max_amount: z.number().nonnegative().nullable().optional(),
    pmo_max_schedule_days: z.number().nonnegative().nullable().optional(),
    currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
    kinds_always_committee: z.array(z.enum(SUBMISSION_KINDS)).max(20).optional(),
    tolerance_pct: z.number().min(0).max(100).optional(),
  }).strict().optional(),
  channels: z.record(z.string().max(60), z.union([channelList, z.record(z.string().max(40), channelList)])).optional(),
  automation: z.object({
    auto_triage: z.boolean().optional(), auto_notify: z.boolean().optional(),
    auto_close_round: z.boolean().optional(), auto_escalate: z.boolean().optional(),
    auto_generate_tasks: z.boolean().optional(), auto_follow_up: z.boolean().optional(),
    auto_close_decision: z.boolean().optional(), auto_escalate_exception: z.boolean().optional(),
    auto_re_present: z.boolean().optional(), auto_ack_escalation: z.boolean().optional(),
    auto_effect_retry: z.boolean().optional(), auto_baseline_effect: z.boolean().optional(),
  }).strict().optional(),
  // Connect bridge: complete settings, activation only. meeting_required and
  // alert_payload are locked by the contract (vote without meeting; the
  // external alert is alert + link only), so any other value is refused.
  connect_bridge: z.object({
    enabled: z.boolean().optional(), allow_formal_meeting: z.boolean().optional(),
    meeting_required: z.literal(false).optional(),
    default_provider: z.enum(["none", "zoom", "google_meet", "teams", "other"]).optional(),
    meeting_duration_minutes: z.number().int().min(5).max(1440).optional(),
    invite_presenter: z.boolean().optional(), invite_sponsor: z.boolean().optional(),
    invite_observers: z.boolean().optional(), invite_alternates_delegates: z.boolean().optional(),
    minutes_as_evidence: z.boolean().optional(),
    decision_alert_enabled: z.boolean().optional(), external_alert_enabled: z.boolean().optional(),
    alert_payload: z.literal("alert_link_only").optional(),
    alert_retry_days: z.number().int().min(0).max(90).optional(),
    alert_channels: z.array(z.enum(["webhook", "email", "chat", "whatsapp", "sms", "telegram", "custom"])).max(7).optional(),
    alert_events: z.array(z.enum(["steering_decision", "steering_decision_suspended"])).max(2).optional(),
  }).strict().optional(),
  notify_members: z.boolean().optional(), show_on_mobile: z.boolean().optional(),
  // Completeness keys (act25): one switch per mandatory file field.
  completeness: z.object({
    evidence_pinned: z.boolean().optional(), deviation_summary: z.boolean().optional(),
    risks: z.boolean().optional(), options: z.boolean().optional(),
    recommendation: z.boolean().optional(),
  }).strict().optional(),
}).strict();
const settingsBody = z.object({
  reason, committee_id: uuid.nullable().optional(),
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  portfolio_id: uuid.nullable().optional(),
  decision_kind: z.enum(SUBMISSION_KINDS).nullable().optional(),
  role_key: z.enum(MEMBER_ROLES).nullable().optional(),
  is_exception: z.boolean().optional(),
  expires_at: z.string().datetime().nullable().optional(),
  exception_approved_by: uuid.nullable().optional(),
  config: configShape,
}).strict();
const submitBody = z.object({
  reason, committee_id: uuid,
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  portfolio_id: uuid.nullable().optional(), project_id: uuid.nullable().optional(),
  site_id: uuid.nullable().optional(),
  kind: z.enum(SUBMISSION_KINDS), title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(8000).default(""),
  sponsor_id: uuid.nullable().optional(), due_at: z.string().datetime().nullable().optional(),
  deviation_summary: z.string().trim().max(8000).default(""),
  risks_summary: z.string().trim().max(8000).default(""),
  options_summary: z.string().trim().max(8000).default(""),
  recommendation: z.string().trim().max(8000).default(""),
  // Claimed only: the route is computed from authority limits in the SQL door.
  exceeds_pmo_delegation: z.boolean().default(false),
  delegation_basis: z.string().trim().max(2000).default(""),
  amount: z.number().nonnegative().nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  schedule_delta_days: z.number().nonnegative().nullable().optional(),
  quorum_policy_id: uuid.nullable().optional(),
  baseline_ref: z.string().trim().max(500).nullable().optional(),
  previous_baseline_ref: z.string().trim().max(500).nullable().optional(),
  change_request_ref: z.string().trim().max(500).nullable().optional(),
  baseline_version_id: uuid.nullable().optional(), board_id: uuid.nullable().optional(),
  milestone_code: z.string().trim().max(80).nullable().optional(),
  proposed_baseline_date: z.string().date().nullable().optional(),
  previous_baseline_date: z.string().date().nullable().optional(),
  parent_submission_id: uuid.nullable().optional(),
  gate_ref: z.string().trim().max(500).nullable().optional(),
  meeting_mode: z.enum(["async", "virtual", "hybrid", "physical"]).optional(),
  evidence: z.array(evidence).min(1).max(100),
}).strict();
const reviewBody = z.object({
  reason, outcome: z.enum(["pass", "return", "advice"]), note: z.string().trim().max(4000).default(""),
  deficiencies: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
}).strict();
const voteBody = z.object({
  reason, choice: z.enum(VOTE_CHOICES), coi_declared: z.boolean().default(false),
  note: z.string().trim().max(2000).default(""),
}).strict();
const actionBody = z.object({
  kind: z.enum(["condition", "task", "direction", "work_package"]).default("condition"),
  pmis_task_ref: z.string().trim().max(500).nullable().optional(),
  pmis_task_id: uuid.nullable().optional(), site_id: uuid.nullable().optional(),
  task_def_id: uuid.nullable().optional(), evidence_required: z.boolean().optional(),
  title: z.string().trim().min(1).max(500), owner_id: uuid,
  due_at: z.string().datetime().nullable().optional(),
}).strict();
const decideBody = z.object({
  reason, outcome: z.enum(DECISION_OUTCOMES),
  idempotency_key: z.string().trim().min(8).max(200).optional(),
  rationale: z.string().trim().min(3).max(8000),
  minutes_text: z.string().trim().max(20000).default(""),
  break_glass: z.object({ second_approver_id: uuid }).strict().optional(),
  trust_proof: z.object({
    esign_verify_valid: z.boolean(), evidence_pack_sha256: sha256,
  }).strict().optional(),
  actions: z.array(actionBody).max(100).default([]),
}).strict();
const evidenceChangeBody = z.object({
  reason, action: z.enum(["replace", "revoke"]), evidence_id: uuid,
  new_evidence: evidence.optional(),
}).strict();
const respondBody = z.object({
  reason, echo_source: z.string().trim().max(80).optional(), kind: z.enum(RESPONSE_KINDS),
  note: z.string().trim().min(3).max(4000),
}).strict();
const escalateBody = z.object({
  reason, echo_source: z.string().trim().max(80).optional(), title: z.string().trim().max(300).optional(), summary: z.string().trim().max(8000).optional(),
  deviation_summary: z.string().trim().max(8000).optional(), risks_summary: z.string().trim().max(8000).optional(),
  options_summary: z.string().trim().max(8000).optional(), recommendation: z.string().trim().max(8000).optional(),
  delegation_basis: z.string().trim().max(2000).optional(), amount: z.number().nonnegative().optional(),
  schedule_delta_days: z.number().nonnegative().optional(),
}).strict();
const closeBody = z.object({
  reason, evidence_note: z.string().trim().min(3).max(4000),
}).strict();
const meetingBody = z.object({
  reason, mode: z.enum(["async", "virtual", "hybrid", "physical"]).optional(),
  meeting_id: uuid.nullable().optional(),
  starts_at: z.string().datetime().optional(), ends_at: z.string().datetime().optional(),
  provider: z.enum(["none", "zoom", "google_meet", "teams", "other"]).optional(),
  join_url: z.string().url().max(500).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
}).strict();

const scheduleMeetingBody = z.object({
  reason, starts_at: z.string().datetime(), ends_at: z.string().datetime().optional(),
  provider: z.enum(["none", "zoom", "google_meet", "teams", "other"]).optional(),
  join_url: z.string().url().regex(/^https:\/\//).max(500).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
  replace: z.boolean().optional(),
  idempotency_key: z.string().trim().min(8).max(200).optional(),
}).strict();

/**
 * Steering committee (item 11, migration 12340): highest approval authority,
 * two-way. The SQL doors enforce computed delegation, membership, term,
 * quorum, alternate/delegate caps, COI, deadline, self-approval, the
 * evidence-pack binding, idempotent PMIS-task/baseline effects with
 * delivery-failure retry, the Connect meeting bridge and the hash-chained
 * event register; this service validates shape, classifies evidence refs
 * with the one document vocabulary, and requires step-up for committee
 * setup, settings and the signed decision.
 */
@Injectable()
export class SteeringCommitteeService {
  constructor(
    private readonly doorSvc: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}
  private async door<T>(sql: Prisma.Sql): Promise<T> {
    return this.doorSvc.doorJ<T>(sql);
  }
  async screen(auth: AuthContext, submissionId?: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    // A decision reference (SC-<uuid>) names its decision; the screen is
    // keyed by submission, so resolve the reference to the decision id and
    // let the caller read that decision from the enriched submissions.
    const refDecisionId = submissionId ? parseDecisionReference(submissionId) : null;
    const pid = submissionId && !refDecisionId ? parse(uuid, submissionId) : null;
    const screen = await this.door<Record<string, unknown>>(Prisma.sql`SELECT steering_committee_json(${pid}::uuid) AS j`);
    const projectBoard = rowOf(await this.door(Prisma.sql`SELECT steering_project_board_json() AS j`));
    const boards = rowsOf(projectBoard.boards) as unknown as BoardCommittee[];
    const today = new Date().toISOString().slice(0, 10);
    const globalCfg = resolveSteeringSettings([rowOf(screen.settings)]);
    const committees: Row[] = rowsOf(screen.committees).map((c): Row => {
      const cfg = resolveSteeringSettings([rowOf(screen.settings), rowOf(c.settings)]);
      const members = rowsOf(c.members);
      return { ...c,
        scope_problems: boardScopeErrors(c as unknown as BoardCommittee),
        voting_blocked: votingBlockedError(cfg, c.enabled !== false),
        vote_without_meeting: voteWithoutMeeting(cfg),
        loosened_keys: loosenedKeys(globalCfg, rowOf(c.settings) as never),
        settings_with_sources: resolveSteeringSettingsWithSources([
          { layer: "global", config: rowOf(screen.settings) as never },
          { layer: "committee", config: rowOf(c.settings) as never }]),
        members: members.map((m) => ({ ...m,
          vote_eligibility: voteEligibility(members as unknown as Member[],
            strOf(m.user_id), cfg, today, !!m.coi_declared_at) })) };
    });
    const committeeById = new Map(committees.map((c) => [strOf(c.id), c]));
    const submissions: Row[] = rowsOf(screen.submissions).map((s): Row => {
      const committee = committeeById.get(strOf(s.committee_id)) ?? {};
      const cfg = resolveSteeringSettings([rowOf(screen.settings), rowOf(committee.settings)]);
      const members = rowsOf(committee.members) as unknown as Member[];
      const round = typeof s.voting_round === "number" ? s.voting_round : null;
      const votes = rowsOf(s.votes)
        .filter((v) => round === null || v.voting_round === round)
        .map((v) => ({ seat_user_id: strOf(v.seat_user_id), voter_id: strOf(v.voter_id),
          choice: v.choice })) as never[];
      const evidence = rowsOf(s.evidence);
      return { ...s,
        delegation_calc_ts: delegationCalc(cfg, {
          kind: strOf(s.kind),
          amount: typeof s.amount === "number" ? s.amount : null,
          schedule_delta_days: typeof s.schedule_delta_days === "number"
            ? s.schedule_delta_days : null }),
        completeness_deficiencies: completenessDeficiencies({
          evidence_pinned: evidence.length > 0,
          deviation_summary: !!strOf(s.deviation_summary).trim(),
          risks: !!strOf(s.risks_summary).trim(),
          options: !!strOf(s.options_summary).trim(),
          recommendation: !!strOf(s.recommendation).trim() }, cfg.completeness),
        tally_ts: tallyVotes(members, votes, cfg, today),
        initial_stage_ts: initialStage(cfg, s.exceeds_pmo_delegation !== false),
        next_stage_ts: nextStage(strOf(s.stage) || initialStage(cfg), "pass", cfg),
        undecided_action: undecidedAction(cfg, round ?? 1),
        event_chain_verified: verifyEventChain(rowsOf(s.events).map((e) => ({
          seq: Number(e.seq ?? 0), submission_id: strOf(s.id), event: strOf(e.event),
          actor_id: typeof e.actor_id === "string" ? e.actor_id : null,
          detail: e.detail ?? null, created_at: strOf(e.created_at),
          prev_hash: strOf(e.prev_hash), event_hash: strOf(e.event_hash) }))),
        responses: rowsOf(s.responses).map((r) => ({ ...r,
          activates: responseActivates(r.kind as never) })),
        decisions: rowsOf(s.decisions).map((d) => ({ ...d,
          binding_ts: outcomeBinding(d.outcome as never),
          fingerprint_ts: decisionFingerprint({ submission_id: strOf(s.id),
            outcome: d.outcome as never, rationale: strOf(d.rationale),
            pack_sha256: strOf(d.pack_sha256), votes: votes as never[] }),
          minutes_fingerprint_ts: minutesFingerprint(strOf(d.pack_sha256), strOf(d.minutes_text)),
          effect_key_ts: effectKey(strOf(d.id), strOf(d.outcome) || "decision"),
          condition_task_keys_ts: conditionTaskKeys(strOf(d.id), rowsOf(d.conditions).length),
          minutes_evidence_effect_ts: minutesEvidenceEffect(),
          decision_ref_id: parseDecisionReference(`SC-${strOf(d.id)}`),
          alert_payload: decisionAlertPayload({
            decision_id: strOf(d.id), submission_id: strOf(s.id),
            committee_id: strOf(s.committee_id), outcome: strOf(d.outcome),
            title: strOf(s.title), at: strOf(d.created_at) }),
          actions: rowsOf(d.actions).map((ac) => ({ ...ac,
            escalation_state: actionEscalation(
              strOf(ac.due_at) || today, today, cfg) })) })) };
    });
    const boardSettings: ProjectBoardSettings = {
      enabled: projectBoard.enabled === true,
      default_escalation_policy: (["parent_steering", "pmo_then_parent", "manual"]
        .includes(strOf(projectBoard.default_escalation_policy))
        ? strOf(projectBoard.default_escalation_policy)
        : PROJECT_BOARD_DEFAULTS.default_escalation_policy) as ProjectBoardSettings["default_escalation_policy"],
      required_for_high_value: projectBoard.required_for_high_value === true };
    const seatCandidates = [...new Map(committees.flatMap((c) => rowsOf(c.members))
      .map((m) => [strOf(m.user_id), { user_id: strOf(m.user_id),
        display_name: strOf(m.display_name), project_role: strOf(m.role) }])).values()];
    const pendingBoards = boards.reduce(
      (n, b) => n + Number((b as unknown as Row).pending_submissions ?? 0), 0);
    return { ...screen, committees, submissions,
      ...(refDecisionId ? { requested_decision_id: refDecisionId } : {}),
      project_board: { ...projectBoard, defaults: PROJECT_BOARD_DEFAULTS,
        events: PROJECT_BOARD_EVENTS,
        zero_code_template: PROJECT_BOARD_ZERO_CODE_TEMPLATE,
        copilot_template: PROJECT_BOARD_COPILOT_TEMPLATE,
        command_center_badge_ts: commandCenterBadge(boardSettings, pendingBoards),
        boards: boards.map((b) => {
          const own = submissions.filter((s) => s.committee_id === b.id);
          return { ...b,
            scope_problems: boardScopeErrors(b),
            event_dedupe_key_ts: boardEventDedupeKey(b.id, "pending_submissions",
              String(Number((b as unknown as Row).pending_submissions ?? 0))),
            parent_cycle: boardParentCycle(boards, b.id, b.parent_committee_id ?? null),
            escalation: boardEscalation({
              settings: boardSettings,
              withinAuthorityTolerance: !own.some((s) => s.exceeds_pmo_delegation === true),
              ackOverdue: own.some((s) => !!strOf(s.ack_deadline)
                && strOf(s.ack_deadline).slice(0, 10) < today
                && ["pmo_review", "sponsor_review", "committee"].includes(strOf(s.stage))),
              undecidedOrQuorumFailed: own.some((s) => strOf(s.stage) === "committee"
                && !!strOf(s.voting_deadline)
                && strOf(s.voting_deadline).slice(0, 10) < today),
              hasParentSteering: !!b.parent_committee_id }),
            seat_candidates: {
              executive: suggestSeatCandidates(seatCandidates, "executive"),
              senior_user: suggestSeatCandidates(seatCandidates, "senior_user"),
              senior_supplier: suggestSeatCandidates(seatCandidates, "senior_supplier") } };
        }) } };
  }
  /** Live submission + its committee settings, for the pre-door guards. */
  private async submissionContext(auth: AuthContext, pid: string) {
    const screen = await this.screen(auth, pid);
    const submission = rowsOf(screen.submissions).find((s) => s.id === pid) ?? {};
    const committee = rowsOf(screen.committees)
      .find((c) => c.id === submission.committee_id) ?? {};
    const cfg = resolveSteeringSettings([rowOf(screen.settings), rowOf(committee.settings)]);
    return { screen, submission, committee, cfg };
  }
  async saveCommittee(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(committeeBody, raw);
    // A legacy committee keeps the default scope_kind "project" without
    // being a board; the executive seat is required only for a linked board.
    const isBoard = Boolean(body.project_id || body.project_code || body.parent_committee_id);
    const seatErrors = boardSeatErrors(body.scope_kind, body.enabled, body.members, isBoard);
    if (seatErrors.length > 0) throw problems.validation(seatErrors.map((e) => ({ path: "/members", code: "invalid", message: e })));
    const current = await this.screen(auth);
    const existing = rowsOf(current.committees).find((c) => c.code === body.code);
    const candidate: BoardCommittee = {
      id: strOf(existing?.id) || `new:${body.code}`, scope_kind: body.scope_kind,
      project_id: body.project_id ?? null, project_code: body.project_code ?? null,
      portfolio_id: body.portfolio_id ?? null, party_key: body.party_key ?? null,
      parent_committee_id: body.parent_committee_id ?? null, enabled: body.enabled };
    const scopeErrors = boardScopeErrors(candidate);
    if (scopeErrors.length > 0) throw problems.validation(scopeErrors.map((e) => ({ path: "/scope_kind", code: "invalid", message: e })));
    const boards = rowsOf(rowOf(current.project_board).boards) as unknown as BoardCommittee[];
    if (boardParentCycle([...boards, candidate], candidate.id, candidate.parent_committee_id ?? null)) {
      throw problems.validation([{ path: "/parent_committee_id", code: "invalid", message: "parent_committee_cycle" }]);
    }
    const { project_id, parent_committee_id, ...committee } = body;
    await this.door(Prisma.sql`SELECT steering_committee_save(${JSON.stringify(committee)}::jsonb, ${r}) AS j`);
    await this.door(Prisma.sql`SELECT steering_project_board_link(${body.code}, ${project_id ?? null}::uuid, ${parent_committee_id ?? null}::uuid, ${r}) AS j`);
    return this.screen(auth);
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(settingsBody, raw);
    delete body.config.version;
    const bridgeErrors = connectBridgeErrors(
      (body.config.connect_bridge ?? {}) as Record<string, unknown>);
    if (bridgeErrors.length > 0) throw problems.validation(bridgeErrors.map((e) => ({ path: "/config/connect_bridge", code: "invalid", message: e })));
    const current = await this.screen(auth);
    const loosened = loosenedKeys(
      resolveSteeringSettings([rowOf(current.settings)]), body.config as never);
    const saved = await this.door(Prisma.sql`SELECT steering_settings_save(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? { ...(saved as Row), loosened_keys: loosened }
      : { result: saved, loosened_keys: loosened };
  }
  async submit(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const { reason: r, ...body } = parse(submitBody, raw);
    const classified = body.evidence.map((e) => ({ ...e, ref_kind: parseDocumentRef(e.ref).kind }));
    return this.door(Prisma.sql`SELECT steering_submit(${JSON.stringify({ ...body, evidence: classified })}::jsonb, ${r}) AS j`);
  }
  async review(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(reviewBody, raw);
    return this.door(Prisma.sql`SELECT steering_review(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async vote(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(voteBody, raw);
    const { committee, cfg } = await this.submissionContext(auth, pid);
    const blocked = votingBlockedError(cfg, committee.enabled !== false);
    if (blocked) throw problems.validation([{ path: "/committee_id", code: "invalid", message: blocked }]);
    return this.door(Prisma.sql`SELECT steering_vote(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async decide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.stepUp.require(auth);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(decideBody, raw);
    const { submission, cfg } = await this.submissionContext(auth, pid);
    const selfError = selfApprovalError(cfg, {
      decider_id: auth.user.id, presenter_id: strOf(submission.presenter_id),
      outcome: body.outcome,
      second_approver_id: body.break_glass?.second_approver_id ?? null });
    if (selfError) throw problems.validation([{ path: "/outcome", code: "invalid", message: selfError }]);
    if (body.trust_proof) {
      const items = rowsOf(submission.evidence).map((e) => ({
        kind: e.kind, ref: e.ref, version_label: e.version_label,
        sha256: e.sha256, status: e.status })) as unknown as EvidenceItem[];
      if (!verifyEvidencePack(items, body.trust_proof.evidence_pack_sha256)) {
        throw problems.validation([{ path: "/trust_proof/evidence_pack_sha256", code: "invalid", message: "evidence_pack_mismatch" }]);
      }
    }
    return this.door(Prisma.sql`SELECT steering_decide(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async evidenceChange(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(evidenceChangeBody, raw);
    const classified = body.new_evidence
      ? { ...body, new_evidence: { ...body.new_evidence, ref_kind: parseDocumentRef(body.new_evidence.ref).kind } }
      : body;
    return this.door(Prisma.sql`SELECT steering_evidence_change(${pid}::uuid, ${JSON.stringify(classified)}::jsonb, ${r}) AS j`);
  }
  async closeAction(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(closeBody, raw);
    return this.door(Prisma.sql`SELECT steering_action_close(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async acknowledge(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_acknowledge(${pid}::uuid, ${r}) AS j`);
  }
  async escalate(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, echo_source, ...body } = parse(escalateBody, raw);
    if (boardEventEchoSuppressed({ echo_source })) {
      return { suppressed: true, echo_source: "project_board", writes: false };
    }
    return this.door(Prisma.sql`SELECT steering_escalate(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async respond(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, echo_source, ...body } = parse(respondBody, raw);
    if (boardEventEchoSuppressed({ echo_source })) {
      return { suppressed: true, echo_source: "project_board", writes: false };
    }
    const saved = await this.door(Prisma.sql`SELECT steering_respond(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
    const activates = responseActivates(body.kind);
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? { ...(saved as Row), activates }
      : { result: saved, activates };
  }
  async meeting(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(meetingBody, raw);
    return this.door(Prisma.sql`SELECT steering_meeting_link(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async scheduleMeeting(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(scheduleMeetingBody, raw);
    const { submission, committee, cfg } = await this.submissionContext(auth, pid);
    const participants = bridgeMeetingParticipants(
      rowsOf(committee.members) as unknown as Member[],
      strOf(submission.presenter_id), cfg,
      new Date().toISOString().slice(0, 10), auth.user.id);
    const saved = await this.door(Prisma.sql`SELECT steering_meeting_schedule(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? { ...(saved as Row), bridge_participants: participants }
      : { result: saved, bridge_participants: participants };
  }
  async captureMinutes(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_meeting_minutes_capture(${pid}::uuid, ${r}) AS j`);
  }
  async retryEffects(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_effects_retry(${pid}::uuid, ${r}) AS j`);
  }
  /** Run-now only: the scheduled server-side tick lives in JobsService. */
  /** Activation test (quota 3): enabled committees, active chairs, pending at committee, resolved settings. */
  async activationTest(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("settings", "edit");
    return this.door(Prisma.sql`SELECT steering_activation_test() AS j`);
  }
  /** Wipe the external Connect-bridge alert configuration and deactivate it; history is kept. */
  async activationWipe(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_activation_wipe(${r}) AS j`);
  }
  /** Clear a committee from the screen: its scoped settings are deleted and
   *  the committee is disabled; with no submissions it is deleted outright.
   *  Historical decisions and evidence are never touched. */
  async committeeClear(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, committee_id } = parse(
      z.object({ reason, committee_id: uuid }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_committee_clear(${committee_id}::uuid, ${r}) AS j`);
  }
  /** 9919: structure/message-task/link-trigger proposals mirrored behind steering_* (counts per source). */
  async proposalMirrorStatus(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    return this.door(Prisma.sql`SELECT steering_proposal_mirror_status() AS j`);
  }
  /** 9919: backfill the orphan-proposal mirror (settings edit, step-up, reason; audited in the door). */
  async proposalMirrorBackfill(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_proposal_mirror_backfill(${r}) AS j`);
  }
  async tick(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    return this.door(Prisma.sql`SELECT steering_automation_run() AS j`);
  }
  async verify(auth: AuthContext, id: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    return this.door(Prisma.sql`SELECT steering_verify(${pid}::uuid) AS j`);
  }
  /** Wave 5a unification: steering_* is the one reference; the nine legacy
   * committee/decision tables mirror into it and native proposals/decisions
   * route back. Status shows linked/total per source table. */
  async unificationStatus(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    return this.door(Prisma.sql`SELECT steering_unification_status() AS j`);
  }
  async unificationSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(z.object({
      reason, enabled: z.boolean().optional(),
      mirror_legacy_to_steering: z.boolean().optional(),
      mirror_steering_to_legacy: z.boolean().optional(),
      route_proposals_to_plc_decisions: z.boolean().optional(),
      route_decisions_to_pmo_register: z.boolean().optional(),
      route_decisions_to_initiation: z.boolean().optional(),
      route_votes_to_plc22: z.boolean().optional(),
      route_votes_to_plc_decisions: z.boolean().optional(),
      default_committee_code: z.string().trim().min(1).max(80).optional(),
      default_committee_name_en: z.string().trim().min(1).max(200).optional(),
      default_committee_name_ar: z.string().trim().min(1).max(200).optional(),
    }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_unification_settings_save(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async unificationBackfill(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_unification_backfill(${r}) AS j`);
  }
  async routeProposal(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const { reason: r, ...body } = parse(z.object({
      reason, committee_id: uuid.optional(), project_code: z.string().trim().max(64).optional(),
      project_id: uuid.optional(), site_id: uuid.optional(),
      party_key: z.string().trim().max(64).optional(), portfolio_id: uuid.optional(),
      kind: z.enum(SUBMISSION_KINDS),
      title: z.string().trim().min(1).max(300), summary: z.string().trim().max(8000).default(""),
      sponsor_id: uuid.optional(), amount: z.number().nonnegative().optional(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      schedule_delta_days: z.number().nonnegative().optional(),
      exceeds_pmo_delegation: z.boolean().optional(),
      delegation_basis: z.string().trim().max(2000).optional(),
      due_at: z.string().datetime().optional(), gate_ref: z.string().trim().max(500).optional(),
      quorum_policy_id: uuid.optional(),
      baseline_ref: z.string().trim().max(500).optional(),
      previous_baseline_ref: z.string().trim().max(500).optional(),
      change_request_ref: z.string().trim().max(500).optional(),
      baseline_version_id: uuid.optional(), board_id: uuid.optional(),
      milestone_code: z.string().trim().max(80).optional(),
      proposed_baseline_date: z.string().date().optional(),
      previous_baseline_date: z.string().date().optional(),
      parent_submission_id: uuid.optional(),
      idempotency_key: z.string().trim().min(8).max(200).optional(),
      meeting_mode: z.enum(["async", "virtual", "hybrid", "physical"]).optional(),
      deviation_summary: z.string().trim().max(8000).optional(),
      risks_summary: z.string().trim().max(8000).optional(),
      options_summary: z.string().trim().max(8000).optional(),
      recommendation: z.string().trim().max(8000).optional(),
      evidence: z.array(z.object({
        kind: z.enum(EVIDENCE_KINDS), ref: z.string().trim().min(1).max(500),
        ref_kind: z.string().trim().max(40).optional(),
        version_label: z.string().trim().min(1).max(80).optional(),
        sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
        content_text: z.string().max(20000).optional(),
        title: z.string().trim().max(300).optional(),
      }).strict()).min(1).max(100),
    }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_route_proposal(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async routeDecision(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(z.object({
      reason, submission_id: uuid, outcome: z.enum(DECISION_OUTCOMES),
      rationale: z.string().trim().min(3).max(8000), evidence: z.string().trim().max(8000).optional(),
      minutes_text: z.string().trim().max(20000).default(""),
      idempotency_key: z.string().trim().min(8).max(200).optional(),
      break_glass: z.object({ second_approver_id: uuid }).strict().optional(),
      trust_proof: z.object({
        esign_verify_valid: z.boolean(), evidence_pack_sha256: sha256,
      }).strict().optional(),
      actions: z.array(actionBody).max(100).default([]),
    }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_route_decision(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async exportEvents(auth: AuthContext, id: string) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    return this.door(Prisma.sql`SELECT steering_events_export(${pid}::uuid) AS j`);
  }
}

