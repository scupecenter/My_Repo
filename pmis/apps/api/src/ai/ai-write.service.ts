import { Injectable, Optional } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { encryptSecret } from "../common/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { DocumentsService } from "../documents/documents.service";
import { RegistersService } from "../registers/registers.service";
import { WorkflowService } from "../workflow/workflow.service";
import { AiService } from "./ai.service";
import { evaluateOutputQc, evaluateQc, QC_DEFAULTS, type QcConfig } from "./ai-qc";
import { classifyProposal } from "./ai-hitl-policy";
import { AiRegistry81Service } from "./ai-registry81.service";
import { isSensitiveKey, REDACTED } from "../common/redact";
import { planOps } from "./ai-ops";
import { plcExternalAssess, PLC_EXTERNAL_SETTINGS_DEFAULT, PLC_EXTERNAL_STORAGE, type PlcExternalSettings } from "./plc-external-read.rules";
import { guardUntrustedMail, meetingTranscriptionGate, proposeInboxTriage, reviewMeetingProposals } from "./meeting-mail-guard";
import { APPROVED_TONE_PROFILES, checkGlossary, checkTone, checkTranslationIntegrity, flagAmbiguities, impersonationGate, isolateBidiTokens } from "./writing-translation-tone";

const WRITE_SCOPES = ["draft_records", "comments", "status_moves", "documents"] as const;
export type WriteScope = (typeof WRITE_SCOPES)[number];

const scopeBody = z.object({
  enabled: z.boolean(), approval_required: z.boolean(),
  phase: z.enum(["off", "pilot", "general"]).optional(),
  pilot_users: z.array(z.string().uuid()).max(200).optional(),
  providers: z.array(z.enum(["local", "external"])).max(2).optional(),
  models: z.array(z.string().min(1).max(120)).max(50).optional(),
}).strict();
const anomalyBody = z.object({
  enabled: z.boolean(), refusals_per_hour: z.number().int().min(1).max(1000),
  user_share_pct: z.number().int().min(1).max(100),
  off_hours: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$/),
  off_hours_max: z.number().int().min(1).max(1000), provider_error_burst: z.number().int().min(1).max(100),
}).strict();
const qcBody = z.object({
  enabled: z.boolean(), evidence_required: z.boolean().optional(), quarantine_on_blocker: z.boolean().optional(),
  anomaly_z: z.number().min(1).max(10).optional(), max_age_hours: z.number().int().min(1).max(8760).nullable().optional(),
  required_fields: z.array(z.string().min(1).max(80)).max(50).optional(),
  duplicate_keys: z.array(z.string().min(1).max(80)).max(20).optional(),
}).strict();
const opsBody = z.object({
  enabled: z.boolean(), mode: z.literal("simulate_only").optional(),
  max_records: z.number().int().min(1).max(1000).optional(), history_days: z.number().int().min(1).max(365).optional(),
}).strict();
const plcDataClass = z.enum(["public", "internal", "confidential", "personal", "financial", "sensitive_location"]);
const plcConnectorBody = z.object({
  key: z.string().min(1).max(80).regex(/^[a-z0-9_.-]+$/), name: z.string().trim().min(1).max(120),
  owner: z.string().trim().min(1).max(120), environment: z.string().trim().min(1).max(40),
  tenant_id: z.string().trim().min(1).max(120), enabled: z.boolean(),
  sources: z.record(z.string().min(1).max(80), z.boolean()),
  read_scope: z.array(z.string().min(1).max(80)).min(1).max(50),
  destination_allowlist: z.array(z.string().min(1).max(253).regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i)).min(1).max(50),
  classification: plcDataClass, retention_hours: z.number().int().min(1).max(720),
}).strict();
const plcExternalBody = z.object({
  enabled: z.boolean(),
  connectors: z.array(plcConnectorBody).max(50).optional(),
  allowances: z.object({ public: z.boolean().optional(), internal: z.boolean().optional(),
    confidential: z.boolean().optional(), personal: z.boolean().optional(),
    financial: z.boolean().optional(), sensitive_location: z.boolean().optional() }).strict().optional(),
  kill_switches: z.object({ global: z.boolean().optional(), tenant: z.boolean().optional(),
    project: z.boolean().optional(), connector: z.boolean().optional(),
    model: z.boolean().optional(), capability: z.boolean().optional() }).strict().optional(),
  rate_limit_per_hour: z.number().int().min(1).max(100000).optional(),
  timeout_seconds: z.number().int().min(1).max(600).optional(),
  cost_cap_per_day: z.number().min(0).max(1000000).optional(),
}).strict().refine((b) => new Set((b.connectors ?? []).map((x) => x.key)).size === (b.connectors ?? []).length,
  { message: "connector keys must be unique" });
const configBody = z.object({
  enabled: z.boolean(),
  scopes: z.object({ draft_records: scopeBody, comments: scopeBody, status_moves: scopeBody, documents: scopeBody }).strict(),
  per_user_daily_writes: z.number().int().min(1).max(500),
  global_daily_writes: z.number().int().min(1).max(50000),
  second_approver: z.boolean().optional(),
  emergency_stop: z.boolean().optional(),
  proposal_ttl_hours: z.number().int().min(1).max(168).optional(),
  maker_checker_scopes: z.array(z.enum(WRITE_SCOPES)).max(4).optional(),
  require_reason: z.boolean().optional(),
  qc: qcBody.optional(),
  ops: opsBody.optional(),
  plc_external: plcExternalBody.optional(),
  anomaly: anomalyBody.optional(),
}).strict();
const putBody = configBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict();
const keyBody = z.object({ scope: z.enum(WRITE_SCOPES), key: z.string().min(8).max(500), reason: z.string().trim().min(3).max(1000) }).strict();
const proposeBody = z.object({
  scope: z.enum(WRITE_SCOPES),
  client_id: z.string().min(8).max(80),
  instruction: z.string().trim().min(3).max(4000),
  /** The record or task the person is looking at. Ids only; the model never chooses a target outside it. */
  target: z.object({
    register_key: z.string().min(1).max(80).regex(/^[a-z0-9_.-]+$/).optional(),
    record_id: z.string().uuid().optional(),
    task_id: z.string().uuid().optional(),
    slot_id: z.string().uuid().optional(),
  }).strict().default({}),
}).strict();
const decideBody = z.object({ reason: z.string().trim().max(1000).optional() }).strict().default({});

/** What the model may return, per scope: a closed list of kinds. Nothing here reaches permissions, roles, settings, security or locks. */
const key = z.string().min(1).max(80).regex(/^[a-z0-9_.-]+$/);
const proposals = {
  draft_records: z.object({ kind: z.literal("record_create"), register_key: key, body: z.record(z.string(), z.unknown()) }).strict(),
  comments: z.union([
    z.object({ kind: z.literal("comment_record"), register_key: key, record_id: z.string().uuid(), text: z.string().min(1).max(4000) }).strict(),
    z.object({ kind: z.literal("comment_task"), task_id: z.string().uuid(), text: z.string().min(1).max(4000) }).strict(),
  ]),
  status_moves: z.union([
    z.object({ kind: z.literal("record_transition"), register_key: key, record_id: z.string().uuid(), action: z.enum(["submit", "review"]) }).strict(),
    z.object({ kind: z.literal("task_transition"), task_id: z.string().uuid(), action: z.enum(["start", "submit"]) }).strict(),
  ]),
  documents: z.object({ kind: z.literal("task_document"), task_id: z.string().uuid(), slot_id: z.string().uuid(), title: z.string().min(1).max(120), text: z.string().min(1).max(20000) }).strict(),
} as const;

type Proposal = Record<string, unknown> & { kind: string };
interface WriteRow extends Record<string, unknown> { id: string; scope: WriteScope; kind: string; status: string; target: Record<string, unknown>; payload: Proposal; approval_required: boolean }

const SHAPES: Record<WriteScope, string> = {
  draft_records: '{"kind":"record_create","register_key":"<register key>","body":{<field code>:<value>, ...}}',
  comments: '{"kind":"comment_record","register_key":"<register key>","record_id":"<uuid>","text":"<comment>"} or {"kind":"comment_task","task_id":"<uuid>","text":"<comment>"}',
  status_moves: '{"kind":"record_transition","register_key":"<register key>","record_id":"<uuid>","action":"submit"|"review"} or {"kind":"task_transition","task_id":"<uuid>","action":"start"|"submit"}',
  documents: '{"kind":"task_document","task_id":"<uuid>","slot_id":"<uuid>","title":"<short title>","text":"<document text>"}',
};

/**
 * AI write side (migration 2020). The model only proposes: it turns the person's instruction into one structured request of a
 * closed kind. The API validates it, shows a dry-run (what would change, nothing changed), and stores it as a proposal. An
 * approved proposal runs through the existing services of the module (the same calls a person's click makes), as the calling
 * user, so the person's own rights, row security, locks and workflow rules apply unchanged and a refusal is recorded. Nothing
 * runs in the background, one proposal runs once, and the person who asked is the one who settles it.
 */
@Injectable()
export class AiWriteService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly registers: RegistersService,
    private readonly workflow: WorkflowService,
    private readonly documents: DocumentsService,
    @Optional() private readonly registry81?: AiRegistry81Service,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  async state(): Promise<Record<string, unknown>> {
    const r = await this.one<Record<string, unknown>>(Prisma.sql`SELECT ai_write_state() AS r`);
    // AI-07/AI-13 guardrails ride the same state door: transcription is off
    // until notice/consent settings say otherwise, and writing uses only the
    // centrally approved tone profiles.
    return {
      ...r,
      meeting_mail_guard: {
        transcription: meetingTranscriptionGate({
          settings: { transcriptionEnabled: false, mode: "consent" },
          participantIds: [], notifiedParticipantIds: [], consentedParticipantIds: [],
        }),
        inbound_mail_is_untrusted: true,
        triage_is_proposal_only: true,
      },
      writing: { approved_tone_profiles: APPROVED_TONE_PROFILES.map((p) => p.id) },
    };
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const { reason, ...parsed } = parse(putBody, raw);
    // Items 130-131 (decision 562): can_execute=false is hard server-side.
    // A scope saved with approval_required=false is stored as true; no
    // setting may turn a proposal into an auto-execution.
    const body = { ...parsed, scopes: Object.fromEntries(
      Object.entries(parsed.scopes).map(([k, v]) => [k, { ...v, approval_required: true }])) };
    await this.access.requireAdmin("ai", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_ai_write_config(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async setKey(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const enc = encryptSecret(this.ai.encKey(), "ai_write_keys", Buffer.from(b.key, "utf8"));
    return this.one(Prisma.sql`SELECT admin_set_ai_write_key(${b.scope}::text, ${enc}::text, ${b.reason}::text) AS r`);
  }

  list(all: boolean, pending = false): Promise<WriteRow[]> {
    return this.one(Prisma.sql`SELECT ai_write_list(${all}::boolean, ${pending}::boolean) AS r`);
  }

  /** The optional second approval: another holder of ai.write confirms; nothing runs, the asker still approves and it runs as the asker. */
  async second(id: string, raw: unknown): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const b = parse(decideBody, raw);
    return this.one(Prisma.sql`SELECT ai_write_second(${id}::uuid, ${b.reason ?? "Second approval"}::text) AS r`);
  }

  /** Two-admin confirm of a staged relaxing governance change (9661): a second ai admin, reason, If-Match. */
  async confirmConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_confirm_ai_write_config(${b.reason}::text, ${etag}::int) AS r`);
  }

  /** Monthly governance review mark (9661). */
  async reviewMark(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ checked: z.array(z.string().min(1).max(200)).max(50), findings: z.string().trim().min(1).max(4000), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT governance_review_mark(${JSON.stringify(b.checked)}::jsonb, ${b.findings}::text, ${b.reason}::text) AS r`);
  }

  /**
   * AI-05 operations manager + natural-language automation draft: a multi-step plan and a historical
   * simulation only, never executed here, off by default (ops block, simulate_only), running with the
   * requester's permissions only. Activation goes through the automation centre / governed proposals.
   */
  async opsPlan(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      instruction: z.string().trim().min(3).max(4000),
      history: z.array(z.object({ at: z.string().max(60), kind: z.string().min(1).max(80),
        record_id: z.string().max(120).optional(), detail: z.string().max(500).optional() }).strict()).max(1000).optional(),
      existing: z.array(z.object({ id: z.string().min(1).max(120), trigger: z.string().min(1).max(80),
        action: z.string().min(1).max(80), target: z.string().max(120).optional() }).strict()).max(200).optional(),
    }).strict(), raw);
    const state = await this.state();
    const w = (state.write ?? {}) as Record<string, unknown>;
    const ops = (state.ops ?? w.ops ?? {}) as { enabled?: boolean; max_records?: number };
    if (ops.enabled !== true || state.can_write !== true) {
      throw problems.validation([{ path: "/instruction", code: "invalid", message: "AI operations drafts are off (ops block) or you do not hold the ai.write right." }]);
    }
    return planOps(b.instruction, { requester_id: auth.user.id, history: b.history, existing: b.existing,
      max_records: ops.max_records }) as unknown as Record<string, unknown>;
  }

  /** PLC-117..125 stored external-read settings (9947 extended in place): off by default, admin-set only. */
  private plcExternalConfig(state: Record<string, unknown>): PlcExternalSettings {
    const w = (state.write ?? {}) as Record<string, unknown>;
    const ext = (state.plc_external ?? w.plc_external ?? {}) as Partial<PlcExternalSettings>;
    return { ...PLC_EXTERNAL_SETTINGS_DEFAULT, ...ext,
      allowances: { ...PLC_EXTERNAL_SETTINGS_DEFAULT.allowances, ...(ext.allowances ?? {}) },
      kill_switches: { ...PLC_EXTERNAL_SETTINGS_DEFAULT.kill_switches, ...(ext.kill_switches ?? {}) },
      connectors: ext.connectors ?? [] };
  }

  /** Stored PLC external-read settings for the settings surface; admin (can_edit) only, secrets never live here. */
  async plcExternalSettings(): Promise<Record<string, unknown>> {
    const state = await this.state();
    if (state.can_edit !== true) throw problems.validation([{ path: "/plc_external", code: "invalid", message: "PLC external-read settings are admin only." }]);
    return { plc_external: this.plcExternalConfig(state), read_only: true, external_write: false,
      training_allowed: false, storage: PLC_EXTERNAL_STORAGE } as unknown as Record<string, unknown>;
  }

  /**
   * PLC-117..125 governed external read assess (compute-only): connector, allowlist, allowances and
   * kill switches come from the stored settings only - the body cannot supply or widen them (strict
   * schema). Nothing is fetched, sent, written or stored; caller-supplied facts are reconciled and
   * labelled, absence is unavailable with manual fallback, never an estimate.
   */
  async plcExternalAssess(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      connector_key: z.string().min(1).max(80), source: z.string().min(1).max(80),
      destination: z.string().min(1).max(253),
      fields: z.array(z.object({ name: z.string().min(1).max(120), value: z.string().max(4000),
        class: plcDataClass, needed: z.boolean() }).strict()).max(100),
      facts: z.array(z.object({ value: z.unknown(), source: z.string().min(1).max(120),
        ref: z.string().max(500).nullable(), retrieved_at: z.string().max(60), valid_until: z.string().max(60),
        freshness_limit_hours: z.number().min(0).max(8760),
        source_confidence: z.number().min(0).max(1), extraction_confidence: z.number().min(0).max(1) }).strict()).max(50),
      cache: z.object({ project_id: z.string().min(1).max(120), permission_fingerprint: z.string().min(1).max(200),
        version: z.string().min(1).max(120), stored_at: z.string().max(60),
        ttl_hours: z.number().min(0).max(8760), revoked: z.boolean().optional() }).strict().optional(),
    }).strict(), raw);
    const state = await this.state();
    const cfg = this.plcExternalConfig(state);
    if (!cfg.enabled || state.can_write !== true) throw problems.validation([{ path: "/connector_key", code: "invalid", message: "PLC external read is off or you do not hold the ai.write right." }]);
    const r = plcExternalAssess(cfg, b, new Date());
    if (r.problems.length) throw problems.validation([{ path: "/connector_key", code: "invalid", message: `PLC external read refused: ${r.problems.join(", ")}.` }]);
    return r as unknown as Record<string, unknown>;
  }

  /** QC settings from the state door (9946): off by default, admin-set only. */
  private qcConfig(state: Record<string, unknown>): QcConfig {
    const w = (state.write ?? {}) as Record<string, unknown>;
    const qc = (state.qc ?? w.qc ?? {}) as Partial<QcConfig>;
    return { ...QC_DEFAULTS, ...qc };
  }

  /** AI-04 unified QC over caller-supplied records (read-only; quarantines blockers, never auto-approves). */
  async qc(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      records: z.array(z.object({ id: z.string().min(1).max(120), fields: z.record(z.string(), z.unknown()),
        evidence: z.array(z.string().min(1).max(300)).max(50).optional(), updated_at: z.string().max(60).optional() }).strict()).max(500),
      required_fields: z.array(z.string().min(1).max(80)).max(50).optional(),
      duplicate_keys: z.array(z.string().min(1).max(80)).max(20).optional(),
      sum_checks: z.array(z.object({ total: z.string().min(1).max(80), parts: z.array(z.string().min(1).max(80)).min(1).max(20) }).strict()).max(20).optional(),
      output: z.object({ total: z.number(), parts: z.array(z.number()).max(200),
        numbers: z.array(z.object({ value: z.number(), citation: z.string().max(300).optional() }).strict()).max(200) }).strict().optional(),
    }).strict(), raw);
    const state = await this.state();
    const cfg = this.qcConfig(state);
    if (!cfg.enabled || state.can_write !== true) throw problems.validation([{ path: "/records", code: "invalid", message: "AI QC is off or you do not hold the ai.write right." }]);
    const result = evaluateQc(b.records, { ...cfg, required_fields: b.required_fields ?? cfg.required_fields,
      duplicate_keys: b.duplicate_keys ?? cfg.duplicate_keys, sum_checks: b.sum_checks ?? cfg.sum_checks });
    return { ...result, ...(b.output ? { output_qc: evaluateOutputQc(b.output) } : {}) } as unknown as Record<string, unknown>;
  }

  /**
   * AI-07 meeting/mail guardrails assess (compute-only): transcription consent gate, cited
   * decision/task proposal review, propose-only inbox triage and untrusted-mail neutralisation.
   * Nothing is transcribed, created, deleted or archived here; a human approves first.
   */
  async meetingMailAssess(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      transcription: z.object({
        settings: z.object({ transcriptionEnabled: z.boolean(), mode: z.enum(["notice", "consent"]) }).strict(),
        participantIds: z.array(z.string().min(1).max(120)).max(500),
        notifiedParticipantIds: z.array(z.string().min(1).max(120)).max(500),
        consentedParticipantIds: z.array(z.string().min(1).max(120)).max(500),
      }).strict().optional(),
      segments: z.array(z.object({ segmentId: z.string().min(1).max(120), speakerId: z.string().min(1).max(120),
        startSeconds: z.number().min(0), text: z.string().max(8000) }).strict()).max(2000).optional(),
      proposals: z.array(z.object({ kind: z.enum(["decision", "task"]), text: z.string().min(1).max(2000),
        citationSegmentId: z.string().max(120), ownerId: z.string().min(1).max(120).optional(),
        dueDate: z.string().max(40).optional() }).strict()).max(500).optional(),
      inbox: z.object({ item: z.object({ id: z.string().min(1).max(120), subject: z.string().max(500),
        body: z.string().max(20000), senderDomain: z.string().max(253) }).strict(),
        knownProjectCodes: z.array(z.string().min(1).max(60)).max(500) }).strict().optional(),
      mail_text: z.string().max(50000).optional(),
    }).strict(), raw);
    const state = await this.state();
    if (state.can_write !== true) throw problems.validation([{ path: "/transcription", code: "invalid", message: "You do not hold the ai.write right." }]);
    return {
      ...(b.transcription ? { transcription: meetingTranscriptionGate(b.transcription) } : {}),
      ...(b.proposals ? { proposals: reviewMeetingProposals(b.segments ?? [], b.proposals) } : {}),
      ...(b.inbox ? { triage: proposeInboxTriage(b.inbox.item, b.inbox.knownProjectCodes) } : {}),
      ...(b.mail_text !== undefined ? { mail: guardUntrustedMail(b.mail_text) } : {}),
    } as unknown as Record<string, unknown>;
  }

  /**
   * AI-13 writing/translation assess (compute-only): protected-token integrity, approved
   * glossary, ambiguity flags, bidi isolation, approved tone profile and the impersonation
   * gate. Nothing is sent or signed here.
   */
  async writingAssess(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      source: z.string().min(1).max(50000),
      translated: z.string().min(1).max(50000),
      glossary: z.array(z.object({ sourceTerm: z.string().min(1).max(200), approvedTarget: z.string().min(1).max(200),
        forbiddenTargets: z.array(z.string().min(1).max(200)).max(50).optional() }).strict()).max(1000).optional(),
      ambiguities: z.array(z.object({ span: z.string().min(1).max(500),
        alternatives: z.array(z.string().min(1).max(500)).min(1).max(20) }).strict()).max(200).optional(),
      tone_profile: z.enum(["formal", "executive", "friendly", "firm", "concise", "technical"]).optional(),
      impersonation: z.object({ signAsPersonId: z.string().min(1).max(120).nullable(),
        authorId: z.string().min(1).max(120),
        delegation: z.object({ fromPersonId: z.string().min(1).max(120), toAuthorId: z.string().min(1).max(120),
          documented: z.boolean(), revoked: z.boolean() }).strict().nullable() }).strict().optional(),
    }).strict(), raw);
    const state = await this.state();
    if (state.can_write !== true) throw problems.validation([{ path: "/source", code: "invalid", message: "You do not hold the ai.write right." }]);
    return {
      integrity: checkTranslationIntegrity(b.source, b.translated),
      glossary_violations: checkGlossary(b.source, b.translated, b.glossary ?? []),
      ambiguities: flagAmbiguities(b.ambiguities ?? []),
      bidi_isolated: isolateBidiTokens(b.translated),
      tone_profiles: APPROVED_TONE_PROFILES.map((t) => t.id),
      ...(b.tone_profile ? { tone: checkTone(b.translated, b.tone_profile) } : {}),
      ...(b.impersonation ? { impersonation: impersonationGate(b.impersonation) } : {}),
    } as unknown as Record<string, unknown>;
  }

  /** Governed-write preview: diff + QC + rollback plan for a closed proposal, executing and storing nothing. */
  async preview(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ scope: z.enum(WRITE_SCOPES), proposal: z.unknown() }).strict(), raw);
    const state = await this.state();
    if (state.can_write !== true) throw problems.validation([{ path: "/scope", code: "invalid", message: "AI writing is off or you do not hold the ai.write right." }]);
    const parsed = proposals[b.scope].safeParse(b.proposal);
    if (!parsed.success) throw problems.validation([{ path: "/proposal", code: "invalid", message: "The proposal is not a closed kind allowed for this scope." }]);
    const proposal = parsed.data as Proposal;
    const dry0 = await this.dryRun(auth, proposal);
    const cfg = this.qcConfig(await this.state());
    const qc = cfg.enabled
      ? evaluateQc([{ id: "proposal", fields: (proposal.body ?? proposal) as Record<string, unknown>, evidence: [b.scope] }], cfg)
      : { enabled: false, decision: "pass", counts: { blocker: 0, warning: 0, note: 0 }, quarantined: [], auto_final_approval: false };
    const dry = { ...dry0, qc, rollback_plan: { compensating_action: dry0.rollback, requires_approval: true, executed: false } };
    return { executed: false, can_execute: false, stored: false, scope: b.scope, proposal, dry_run: dry, qc,
      approval_required: true, auto_final_approval: false,
      rollback_plan: { compensating_action: dry0.rollback, requires_approval: true, executed: false } };
  }

  /** Rollback preview for one of the asker's settled requests: the compensating action, never executed here. */
  async rollbackPreview(id: string): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const mine = await this.list(false);
    const row = mine.find((r) => r.id === id) as (WriteRow & { dry_run?: Record<string, unknown> }) | undefined;
    if (!row) throw problems.notFound();
    return { id, status: row.status, executed: false, approval_required: true,
      rollback_plan: { compensating_action: row.dry_run?.rollback ?? "reverse through the normal door of the affected record",
        requires_approval: true, note: "submit the compensating action as a new governed proposal; it is audited like any write" } };
  }

  /** Asks the model for one proposal, validates it, runs the dry-run and stores it as a proposal. It never runs here: can_execute=false (items 130-131), a human approves in decide(). */
  async propose(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(proposeBody, raw);
    await this.one(Prisma.sql`SELECT ai_write_gate(${b.scope}::text, ${true}::boolean) AS r`); // refuses before any model call
    const prompt = [
      `You prepare ONE write request for a project-management system. Reply with a single JSON object and nothing else.`,
      `Allowed shape for scope ${b.scope}: ${SHAPES[b.scope]}`,
      `Use only the ids given in the context below. If the instruction cannot be done with this shape, reply {"kind":"none"}.`,
      `Context (ids the person is looking at): ${JSON.stringify(b.target)}`,
      `Instruction from the person: ${b.instruction}`,
    ].join("\n");
    const reply = await this.ai.runWrite(b.scope, prompt);
    const proposal = this.parseProposal(b.scope, reply.text);
    this.checkInContext(proposal, b.target);
    // Item 37 hard ban: PAC/FAC issuance, custody transfer and retention
    // release are never AI proposals. Refused before anything is stored;
    // no approval or setting lifts it (the DB door refuses it too).
    const verdict = classifyProposal(b.scope, proposal, b.target as Record<string, unknown>);
    if (verdict.hardBanned) {
      throw problems.validation([{ path: "/instruction", code: "invalid",
        message: "AI may not propose PAC/FAC issuance, custody transfer or retention release. A person does that through its own door." }]);
    }
    const dry0 = await this.dryRun(auth, proposal);
    const cfg = this.qcConfig(await this.state());
    const qc = cfg.enabled
      ? evaluateQc([{ id: "proposal", fields: (proposal.body ?? proposal) as Record<string, unknown>, evidence: [b.scope] }], cfg)
      : { enabled: false, decision: "pass", counts: { blocker: 0, warning: 0, note: 0 }, quarantined: [], auto_final_approval: false };
    const dry = { ...dry0, qc, rollback_plan: { compensating_action: dry0.rollback, requires_approval: true, executed: false } };
    const row = await this.one<WriteRow>(Prisma.sql`SELECT ai_write_propose(${b.client_id}::text, ${b.scope}::text, ${proposal.kind}::text, ${JSON.stringify(b.target)}::jsonb,
      ${JSON.stringify(proposal)}::jsonb, ${JSON.stringify(dry)}::jsonb, ${b.instruction}::text, ${reply.provider}::text, ${reply.model}::text) AS r`);
    // Critical/QC-flagged proposals are never finally approved automatically, even in a relaxed scope.
    // 99985 HITL: a sensitive action (status move, document, money/identity/credential
    // fields) never executes silently either — QC passing is not a human decision.
    // It stays proposed for the asker's explicit approval, whatever the scope says.
    // Item 81 (decision 551): while the layer is on, every proposed action
    // enters HITL (ai.action_proposed) and nothing auto-executes, whatever
    // the scope relaxation or QC say — can_execute is false.
    // Items 130-131 (decision 562): can_execute=false, hard. There is no
    // auto-execute path left in propose(): a relaxed scope, a QC pass and a
    // non-sensitive classification together still only produce a proposal
    // that waits for the asker's explicit human approval in decide().
    if (this.registry81) {
      await this.registry81.hitlPropose({ proposal_ref: row.id, action_kind: proposal.kind,
        scope: b.scope, sensitive: verdict.sensitive, reasons: verdict.reasons });
    }
    return { ...row, approval_required: true, can_execute: false, executed: false,
      hitl: { sensitive: verdict.sensitive, reasons: verdict.reasons, auto_executed: false,
        maker_checker_required: verdict.makerCheckerRequired } };
  }

  /** The person who asked approves (and the proposal runs once) or rejects. */
  async decide(auth: AuthContext, id: string, approve: boolean, raw: unknown): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    if (approve) {
      const mine = await this.list(false);
      const row = mine.find((r) => r.id === id) as (WriteRow & { dry_run?: { qc?: { decision?: string } } }) | undefined;
      // Item 37, re-checked on the stored payload at settle time: a
      // sovereign proposal stored before 999696 still cannot be approved,
      // and a sensitive one needs the independent second approver first
      // (ai_write_decide enforces both in the database as well).
      if (row?.payload) {
        const verdict = classifyProposal(row.scope, row.payload, row.target);
        if (verdict.hardBanned) {
          throw problems.validation([{ path: "/id", code: "invalid",
            message: "AI may not propose PAC/FAC issuance, custody transfer or retention release. Reject this proposal." }]);
        }
        if (verdict.makerCheckerRequired && !(row as { second_approved?: boolean }).second_approved) {
          throw problems.validation([{ path: "/id", code: "invalid",
            message: "Maker-checker: a second, independent person with the ai.write right must approve this sensitive proposal first." }]);
        }
      }
      if (row?.dry_run?.qc?.decision === "blocked") {
        throw problems.validation([{ path: "/id", code: "invalid", message: "QC quarantined this proposal (blocker findings). Reject it or submit a corrected proposal; it cannot be approved as-is." }]);
      }
    }
    const b = parse(decideBody, raw);
    return this.settle(auth, id, approve, b.reason ?? (approve ? "Approved" : "Rejected"));
  }

  private async settle(auth: AuthContext, id: string, approve: boolean, reason: string): Promise<Record<string, unknown>> {
    const row = await this.one<WriteRow>(Prisma.sql`SELECT ai_write_decide(${id}::uuid, ${approve}::boolean, ${reason}::text) AS r`);
    // Item 81: record the human decision + ai.action_approved (inert while OFF).
    await this.registry81?.hitlDecide(id, approve, reason);
    if (!approve) return row;
    // A savepoint keeps a refused write from aborting the request: its own changes roll back, the outcome row is still written.
    await this.db.tx.$executeRaw`SAVEPOINT ai_write_run`;
    let result: Record<string, unknown> | null = null;
    let code = "";
    try {
      result = await this.execute(auth, row.scope, row.payload);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT ai_write_run`;
    } catch (e) {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT ai_write_run`;
      code = (e instanceof Error ? e.message : "error").slice(0, 120) || "error";
    }
    return this.one(Prisma.sql`SELECT ai_write_finish(${id}::uuid, ${result !== null}::boolean, ${code || null}::text, ${result === null ? null : JSON.stringify(result)}::jsonb) AS r`);
  }

  private parseProposal(scope: WriteScope, text: string): Proposal {
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    const m = start >= 0 && end > start ? text.slice(start, end + 1) : null;
    let json: unknown;
    try { json = m ? JSON.parse(m) : null; } catch { json = null; }
    const r = proposals[scope].safeParse(json);
    if (!r.success) throw problems.validation([{ path: "/instruction", code: "invalid", message: "The assistant could not turn this into a request it is allowed to make. Say what to do more exactly." }]);
    return r.data as Proposal;
  }

  /** Where the person gave a target, the model may not move it to another record or task. */
  private checkInContext(p: Proposal, t: z.infer<typeof proposeBody>["target"]): void {
    const same = (a: unknown, b: unknown) => b === undefined || a === b;
    if (!same(p.register_key, t.register_key) || !same(p.record_id, t.record_id) || !same(p.task_id, t.task_id) || !same(p.slot_id, t.slot_id)) {
      throw problems.validation([{ path: "/target", code: "invalid", message: "The proposal points outside the record the request was made on." }]);
    }
  }

  /** Validates the target as the person (they can read it) and says what would change. Changes nothing. */
  private async dryRun(auth: AuthContext, p: Proposal): Promise<Record<string, unknown>> {
    switch (p.kind) {
      case "record_create": return { would: "create a draft record", register_key: p.register_key, records_affected: 1, diff: Object.entries(p.body as object).map(([field, after]) => ({ field, before: null, after: isSensitiveKey(field) ? REDACTED : after })), rollback: "withdraw or delete the created draft through its normal door" };
      case "comment_record": case "record_transition":
        await this.registers.get(auth, p.register_key as string, p.record_id as string);
        return p.kind === "comment_record" ? { would: "post this comment as you", records_affected: 1, diff: [{ field: "comment", before: null, after: p.text }], rollback: "delete the comment through its normal door" } : { would: `move the record: ${String(p.action)}`, records_affected: 1, diff: [{ field: "state", before: "current", after: p.action }], rollback: "move it back through the workflow door if the workflow allows" };
      case "comment_task": case "task_transition": case "task_document":
        await this.workflow.comments(auth, p.task_id as string, {});
        return p.kind === "comment_task" ? { would: "post this comment as you", records_affected: 1, diff: [{ field: "comment", before: null, after: p.text }], rollback: "delete the comment through its normal door" }
          : p.kind === "task_transition" ? { would: `move the task: ${String(p.action)}`, records_affected: 1, diff: [{ field: "state", before: "current", after: p.action }], rollback: "move it back through the workflow door if the workflow allows" }
          : { would: "attach this text document to the task slot", title: p.title, characters: String(p.text).length, records_affected: 1, diff: [{ field: "document", before: null, after: p.title }], rollback: "remove the document through its normal door" };
      default: throw problems.validation([{ path: "/kind", code: "invalid", message: "This kind of request is not allowed." }]);
    }
  }

  private async execute(auth: AuthContext, scope: WriteScope, p: Proposal): Promise<Record<string, unknown>> {
    if (!proposals[scope].safeParse(p).success) throw new Error("invalid proposal");
    switch (p.kind) {
      case "record_create": { const r = await this.registers.create(auth, p.register_key as string, p.body); return { id: r.id ?? null }; }
      case "comment_record": { const r = await this.registers.addComment(auth, p.register_key as string, p.record_id as string, { body: p.text }); return { id: (r as { id?: string }).id ?? null }; }
      case "comment_task": { const r = await this.workflow.addComment(auth, p.task_id as string, { body: p.text }); return { id: r.id }; }
      case "record_transition": { await this.registers.transition(auth, p.register_key as string, p.record_id as string, p.action as "submit" | "review", undefined, {}); return { moved: p.action }; }
      case "task_transition":
        if (p.action === "start") await this.workflow.start(auth, p.task_id as string, undefined, {});
        else await this.workflow.transition(auth, p.task_id as string, "submit", undefined, {});
        return { moved: p.action };
      case "task_document": {
        const name = `${String(p.title).replace(/[^\p{L}\p{N} _.-]/gu, "").slice(0, 80) || "ai-document"}.txt`;
        const f = await this.documents.upload(auth, p.task_id as string, p.slot_id as string, { buffer: Buffer.from(String(p.text), "utf8"), originalname: name }, {});
        return { id: (f as { id?: string }).id ?? null };
      }
      default: throw new Error("kind not allowed");
    }
  }
}
