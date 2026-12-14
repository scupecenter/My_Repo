import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { encryptSecret } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { DocumentsService } from "../documents/documents.service";
import { RegistersService } from "../registers/registers.service";
import { WorkflowService } from "../workflow/workflow.service";
import { AiService } from "./ai.service";

export const WRITE_SCOPES = ["draft_records", "comments", "status_moves", "documents"] as const;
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
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  state(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT ai_write_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const { reason, ...body } = parse(putBody, raw);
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

  /** Two-admin confirm of a staged relaxing governance change (9650): a second ai admin, reason, If-Match. */
  async confirmConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_confirm_ai_write_config(${b.reason}::text, ${etag}::int) AS r`);
  }

  /** Monthly governance review mark (9650). */
  async reviewMark(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ checked: z.array(z.string().min(1).max(200)).max(50), findings: z.string().trim().min(1).max(4000), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT governance_review_mark(${JSON.stringify(b.checked)}::jsonb, ${b.findings}::text, ${b.reason}::text) AS r`);
  }

  /**
   * AI-05 operations/automation draft from natural language: a plan only, never executed here. Deterministic
   * simulation over the instruction: steps, approval points, loop/conflict detection and impact estimate.
   * Activation goes through the existing automation centre and write-proposal doors with their approvals.
   */
  async opsPlan(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ instruction: z.string().trim().min(3).max(4000) }).strict(), raw);
    const state = await this.state();
    if (state.can_write !== true) throw problems.validation([{ path: "/instruction", code: "invalid", message: "AI writing is off or you do not hold the ai.write right; an operations draft needs it." }]);
    const text = b.instruction.toLowerCase();
    const triggers = ["when", "whenever", "every", "daily", "weekly", "عند", "كل", "يوميا", "أسبوعيا"].filter((w) => text.includes(w));
    const actions = ["create", "comment", "approve", "notify", "assign", "move", "إنشاء", "تعليق", "اعتماد", "إشعار", "إسناد", "نقل"].filter((w) => text.includes(w));
    const loops: string[] = [];
    if (triggers.length > 0 && actions.some((a) => ["create", "move", "إنشاء", "نقل"].includes(a))) loops.push("trigger action may re-trigger itself: add a guard condition and a per-record idempotency key before activation");
    if (/delete|حذف/.test(text)) loops.push("deletion is never automated: route it as a proposal for human approval");
    return {
      status: "draft", executed: false, instruction: b.instruction,
      plan: [
        { step: 1, kind: "trigger", detail: triggers.length ? `on: ${triggers.join(", ")}` : "manual start (no trigger named)" },
        { step: 2, kind: "simulate", detail: "dry-run over current data as the requester; nothing changes" },
        { step: 3, kind: "approval", detail: "a named approver confirms the simulated diff and record count" },
        { step: 4, kind: "execute", detail: actions.length ? `through existing doors: ${actions.join(", ")}` : "no recognised action: refine the instruction" },
        { step: 5, kind: "monitor", detail: "idempotency key per record, daily cap, dead-letter list, instant stop" },
      ],
      simulation: { records_affected: 0, note: "estimate only until the dry-run runs in the automation centre" },
      loops, impact: { risk: loops.length ? "review" : "low", approval_required: true },
      activation: "create it in the automation centre from this draft; it stays off until approved there",
    };
  }

  /** Asks the model for one proposal, validates it, runs the dry-run and stores it. Runs it at once only when the scope needs no approval. */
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
    const dry = await this.dryRun(auth, proposal);
    const row = await this.one<WriteRow>(Prisma.sql`SELECT ai_write_propose(${b.client_id}::text, ${b.scope}::text, ${proposal.kind}::text, ${JSON.stringify(b.target)}::jsonb,
      ${JSON.stringify(proposal)}::jsonb, ${JSON.stringify(dry)}::jsonb, ${b.instruction}::text, ${reply.provider}::text, ${reply.model}::text) AS r`);
    if (row.status === "proposed" && !row.approval_required) return this.settle(auth, row.id, true, "No approval needed for this scope");
    return row;
  }

  /** The person who asked approves (and the proposal runs once) or rejects. */
  async decide(auth: AuthContext, id: string, approve: boolean, raw: unknown): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const b = parse(decideBody, raw);
    return this.settle(auth, id, approve, b.reason ?? (approve ? "Approved" : "Rejected"));
  }

  private async settle(auth: AuthContext, id: string, approve: boolean, reason: string): Promise<Record<string, unknown>> {
    const row = await this.one<WriteRow>(Prisma.sql`SELECT ai_write_decide(${id}::uuid, ${approve}::boolean, ${reason}::text) AS r`);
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
    const m = /\{[\s\S]*\}/.exec(text);
    let json: unknown;
    try { json = m ? JSON.parse(m[0]) : null; } catch { json = null; }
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
      case "record_create": return { would: "create a draft record", register_key: p.register_key, records_affected: 1, diff: Object.entries(p.body as object).map(([field, after]) => ({ field, before: null, after })), rollback: "withdraw or delete the created draft through its normal door" };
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
