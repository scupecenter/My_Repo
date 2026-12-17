import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { parseDocumentRef } from "../engines/document-esign";
import { DECISION_OUTCOMES, EVIDENCE_KINDS, MEMBER_ROLES, SUBMISSION_KINDS, VOTE_CHOICES } from "./steering-committee.rules";

const uuid = z.string().uuid();
const reason = z.string().trim().min(3).max(1000);
const sha256 = z.string().regex(/^[0-9a-fA-F]{64}$/);
const evidence = z.object({
  kind: z.enum(EVIDENCE_KINDS), ref: z.string().trim().min(1).max(500),
  version_label: z.string().trim().min(1).max(80), sha256,
  title: z.string().trim().max(300).default(""),
}).strict();
const member = z.object({
  user_id: uuid, role: z.enum(MEMBER_ROLES),
  status: z.enum(["active", "suspended", "ended"]).default("active"),
  term_start: z.string().date().optional(), term_end: z.string().date().nullable().optional(),
  alternate_user_id: uuid.nullable().optional(), delegate_user_id: uuid.nullable().optional(),
  delegate_from: z.string().date().nullable().optional(), delegate_to: z.string().date().nullable().optional(),
  coi_declared_at: z.string().datetime().nullable().optional(),
  coi_note: z.string().trim().max(1000).nullable().optional(),
}).strict();
const committeeBody = z.object({
  reason, code: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/),
  name_en: z.string().trim().min(1).max(200), name_ar: z.string().trim().max(200).nullable().optional(),
  scope_kind: z.enum(["global", "project", "party"]).default("global"),
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  enabled: z.boolean().default(true), members: z.array(member).min(1).max(200),
}).strict();
const configShape = z.object({
  enabled: z.boolean().optional(), quorum_pct: z.number().min(1).max(100).optional(),
  quorum_min: z.number().int().min(1).max(100).optional(),
  require_chair_for_quorum: z.boolean().optional(), sponsor_votes: z.boolean().optional(),
  secretary_votes: z.boolean().optional(), require_pmo_review: z.boolean().optional(),
  require_sponsor_review: z.boolean().optional(), require_coi_declaration: z.boolean().optional(),
  allow_delegation: z.boolean().optional(), allow_alternate: z.boolean().optional(),
  decision_due_days: z.number().int().min(1).max(365).optional(),
  condition_due_days: z.number().int().min(1).max(1095).optional(),
  reminder_days_before: z.number().int().min(0).max(90).optional(),
  escalate_after_days: z.number().int().min(0).max(90).optional(),
  membership_warn_days: z.number().int().min(0).max(365).optional(),
  sign_decision: z.boolean().optional(), sign_minutes: z.boolean().optional(),
  meeting_mode: z.enum(["async", "virtual", "hybrid"]).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  automation: z.object({
    auto_triage: z.boolean().optional(), auto_notify: z.boolean().optional(),
    auto_close_round: z.boolean().optional(), auto_escalate: z.boolean().optional(),
    auto_generate_tasks: z.boolean().optional(), auto_follow_up: z.boolean().optional(),
    auto_close_decision: z.boolean().optional(), auto_escalate_exception: z.boolean().optional(),
  }).strict().optional(),
  notify_members: z.boolean().optional(), show_on_mobile: z.boolean().optional(),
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
}).strict();
const meetingBody = z.object({
  reason, starts_at: z.string().datetime(),
  ends_at: z.string().datetime().nullable().optional(),
  provider: z.enum(["none", "zoom", "google_meet", "teams", "other"]).optional(),
  join_url: z.string().trim().max(500).regex(/^https:\/\//).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
  replace: z.boolean().default(false),
  idempotency_key: z.string().trim().min(8).max(200).optional(),
}).strict();
const settingsBody = z.object({
  reason, committee_id: uuid,
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  decision_kind: z.enum(SUBMISSION_KINDS).nullable().optional(),
  config: configShape,
}).strict();
const submitBody = z.object({
  reason, committee_id: uuid,
  project_code: z.string().trim().max(64).nullable().optional(),
  party_key: z.string().trim().max(64).nullable().optional(),
  kind: z.enum(SUBMISSION_KINDS), title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(8000).default(""),
  sponsor_id: uuid.nullable().optional(), due_at: z.string().datetime().nullable().optional(),
  deviation_summary: z.string().trim().max(8000).default(""),
  risks_summary: z.string().trim().max(8000).default(""),
  options_summary: z.string().trim().max(8000).default(""),
  recommendation: z.string().trim().max(8000).default(""),
  exceeds_pmo_delegation: z.boolean().default(false),
  delegation_basis: z.string().trim().max(2000).default(""),
  amount: z.number().nonnegative().nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  quorum_policy_id: uuid.nullable().optional(),
  baseline_ref: z.string().trim().max(500).nullable().optional(),
  previous_baseline_ref: z.string().trim().max(500).nullable().optional(),
  change_request_ref: z.string().trim().max(500).nullable().optional(),
  parent_submission_id: uuid.nullable().optional(),
  gate_ref: z.string().trim().max(500).nullable().optional(),
  voting_deadline: z.string().datetime().nullable().optional(),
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
  title: z.string().trim().min(1).max(500), owner_id: uuid,
  due_at: z.string().datetime().nullable().optional(),
}).strict();
const decideBody = z.object({
  reason, outcome: z.enum(DECISION_OUTCOMES),
  idempotency_key: z.string().trim().min(8).max(200).optional(),
  rationale: z.string().trim().min(3).max(8000),
  minutes_text: z.string().trim().max(20000).default(""),
  actions: z.array(actionBody).max(100).default([]),
}).strict();
const evidenceChangeBody = z.object({
  reason, action: z.enum(["replace", "revoke"]), evidence_id: uuid,
  new_evidence: evidence.optional(),
}).strict();
const respondBody = z.object({
  reason, kind: z.enum(["opinion", "recommendation", "notification"]),
  note: z.string().trim().min(3).max(4000),
}).strict();
const escalateBody = z.object({
  reason, title: z.string().trim().max(300).optional(), summary: z.string().trim().max(8000).optional(),
  deviation_summary: z.string().trim().max(8000).optional(), risks_summary: z.string().trim().max(8000).optional(),
  options_summary: z.string().trim().max(8000).optional(), recommendation: z.string().trim().max(8000).optional(),
  delegation_basis: z.string().trim().max(2000).optional(), amount: z.number().nonnegative().optional(),
}).strict();
const closeBody = z.object({
  reason, evidence_note: z.string().trim().min(3).max(4000),
}).strict();

/**
 * Steering committee (item 11, migration 12340): highest approval authority,
 * two-way. The SQL doors enforce membership, term, quorum, delegation,
 * alternate, COI and the evidence-pack binding; this service validates shape,
 * classifies evidence refs with the one document vocabulary, and requires
 * step-up for committee setup, settings and the signed decision.
 */
@Injectable()
export class SteeringCommitteeService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}
  private async door<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return rows[0]!.j;
  }
  async screen(auth: AuthContext) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    return this.door(Prisma.sql`SELECT steering_committee_json() AS j`);
  }
  async saveCommittee(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(committeeBody, raw);
    return this.door(Prisma.sql`SELECT steering_committee_save(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("settings", "edit");
    await this.stepUp.require(auth);
    const { reason: r, ...body } = parse(settingsBody, raw);
    return this.door(Prisma.sql`SELECT steering_settings_save(${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async submit(auth: AuthContext, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const { reason: r, ...body } = parse(submitBody, raw);
    // Evidence refs use the one documents vocabulary (slot:/record:); legacy
    // free-text refs stay readable but are classified, never silently a slot.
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
    return this.door(Prisma.sql`SELECT steering_vote(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async decide(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    await this.stepUp.require(auth);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(decideBody, raw);
    return this.door(Prisma.sql`SELECT steering_decide(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async evidenceChange(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(evidenceChangeBody, raw);
    return this.door(Prisma.sql`SELECT steering_evidence_change(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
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
    const { reason: r, ...body } = parse(escalateBody, raw);
    return this.door(Prisma.sql`SELECT steering_escalate(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async respond(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(respondBody, raw);
    return this.door(Prisma.sql`SELECT steering_respond(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async scheduleMeeting(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r, ...body } = parse(meetingBody, raw);
    return this.door(Prisma.sql`SELECT steering_meeting_schedule(${pid}::uuid, ${JSON.stringify(body)}::jsonb, ${r}) AS j`);
  }
  async captureMinutes(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAnyModuleView(auth, ["dashboard", "reports"]);
    const pid = parse(uuid, id);
    const { reason: r } = parse(z.object({ reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT steering_meeting_minutes_capture(${pid}::uuid, ${r}) AS j`);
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
}
