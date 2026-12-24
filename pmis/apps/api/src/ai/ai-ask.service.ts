import { Injectable, Optional } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import type { AuthContext } from "../auth/auth.types";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { AiService } from "./ai.service";
import { AiReaderService, kindParam, type AiRecordView } from "./ai-reader.service";
import { redactText } from "./ai.client";
import type { AiSource } from "./ai-features.service";
import { applyContext, askContextBody, buildBundle, clarificationFor, type AskBundle, type AskContext } from "./ai-ask-bundle";
import { ASK_MAX_QUESTION_CHARS, askAuditContext, assertAskEnabled, assertAskInternalParty, assertDailyCap, assertQuestionWithinCap, filterToAskPortfolioScope, filterToAskProjectScope, resolveAskCaps, type AskCaps } from "../ask/ask-contract";
import { askPortfolioRecordKeys, askProjectRecordKeys, assertAskCallerInternal, assertAskPortfolioScope, assertAskProjectScope } from "../db/db-call.service";
import { TRAINING_CATALOG, gradeTrainingQuiz, publicTrainingModule, trainingProgress, trainingServeGate } from "./training-sandbox";
import { AiRegistry81Service } from "./ai-registry81.service";
import { citationInstruction, type Ai81Verdict } from "./ai-registry81.rules";

const askBody = z
  .object({
    question: z.string().trim().min(1).max(ASK_MAX_QUESTION_CHARS),
    records: z.array(z.object({ kind: kindParam, id: z.string().max(64) }).strict()).min(1).max(10000).optional(),
    /** 9734: continue an ask session (ITEM-ASK-MEMORY); without it the ask is stateless, exactly as before. */
    session_id: z.string().uuid().optional(),
    /** 9735: rank candidates through the semantic index first; every hit is re-read as the caller before it joins the prompt. */
    semantic: z.boolean().optional(),
    /** AI-02/ASK/QAL-03: the structured context envelope (surface, selection, filters, period, language).
     *  The server validates it and re-reads the selection as the caller; the client grants nothing. */
    context: askContextBody.optional(),
    /** ASK-03: the chosen option id of a clarification the bundle asked for; recorded in the visible state. */
    clarification_answer: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const convertBody = z
  .object({
    session_id: z.string().uuid(),
    kind: z.enum(["task", "report", "decision"]),
    title: z.string().trim().min(1).max(300),
    note: z.string().trim().max(2000).optional(),
  })
  .strict();

const sessionCreateBody = z.object({ context: askContextBody.optional() }).strict();

const trainingGradeBody = z
  .object({
    module_id: z.string().trim().min(1).max(80),
    answers: z.record(z.string().max(80), z.string().max(80)),
  })
  .strict();

/** One stored turn of an ask session. */
interface AskTurn {
  seq: number;
  question: string;
  answer: string;
  sources: AiSource[];
  created_at: string;
}

/** A session as the list door returns it. */
export interface AskSessionSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
  /** Structured dialogue state (context, filters, period, proposals, turn count, last sources), visible to the owner. */
  state?: Record<string, unknown>;
}

/** A session with its turns, as the get door returns it. */
export interface AskSession extends AskSessionSummary {
  turns: AskTurn[];
}

export interface AskAnswer {
  id: string | null;
  text: string;
  sources: AiSource[];
  /** Item 81: server-verified [record:id] citation verdict; present only while the flag is on. */
  citations81?: Ai81Verdict;
  /** INT-02: the one unified result bundle every surface renders (answer, table, chart, openable citations,
   *  query plan, QC warnings, clarification, proposed actions, execution status, visible state). */
  bundle: AskBundle;
}

interface MemoryCfg {
  context_turns?: number;
  context_chars?: number;
  context_max_selection?: number;
  clarification_enabled?: boolean;
  proposals_enabled?: boolean;
}

/** Memory carried into a follow-up: the last 10 turns, 6000 characters at most, the oldest dropped first (design caps). */
const MEMORY_TURNS = 10;
const MEMORY_BUDGET = 6000;

/**
 * The free-form ask (BUILD-AI-01 lane D, contract 0.15.9588, migration 9588): one question over the records of the AI
 * record reader. With anchor records (the "Ask about this record" button sends them) the answer is about exactly those;
 * without anchors the question itself is the text filter across the five kinds. Either way every record is read as the
 * caller through the reader (row security, masked fields omitted, hidden records never revealed), at most the record
 * cap in force. The answer cites the records read; the call is an ai_calls row like any feature call, behind the ask
 * feature switch (default off).
 *
 * Ask memory (contract 0.15.9734, migration 9734): with the ask_memory switch on (default off) the caller may pass a
 * session_id; the session's recent turns are prepended to the prompt as "Conversation so far:" and the turn is stored.
 * A session belongs to its owner alone (the doors answer 404 to anyone else), lives 24 hours from its last turn and is
 * wiped by the daily sweep and by any data reset. The citations spec is unchanged: sources are this turn's records only.
 *
 * AI-02 / ASK / INT (same carrier): the dialogue state is structured and visible (context envelope with surface,
 * server-verified selection, filters, period, language - stored on the session and returned in every bundle);
 * ambiguous questions get a clarification with options instead of a guess (no model call, no stored turn); every
 * answer returns the unified INT-02 bundle whose table, chart counts, plan and openable citations are computed
 * deterministically from the records read; an answer converts to a proposed task / report / decision only
 * (POST /ai/ask/convert - a proposal in the session state, audited, never executed here).
 */
@Injectable()
export class AiAskService {
  constructor(
    private readonly reader: AiReaderService,
    private readonly ai: AiService,
    private readonly db: DbService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly registry81?: AiRegistry81Service,
  ) {}

  /** The Ask module lookup behind availability and every delegation on this
   * door: POST /ai/ask answers through AskService.answerQuestion, the one
   * Ask answer engine over AiService.runFeature; this service never prompts
   * a model itself. */
  private async askModule(): Promise<{
    answerQuestion(auth: AuthContext, input: {
      question: string;
      records?: { kind: string; id: string }[];
      preReadRecords?: { kind: string; id: string; display: string; fields: { code: string; value: string | number | boolean | null }[] }[];
      extraPromptLines?: string[];
      context?: { surface?: string; screen?: string; project_id?: string; portfolio_id?: string } | null;
      history?: { role: "question" | "answer"; text: string }[];
    }, knownFeatures?: undefined, countedAlready?: boolean): Promise<{
      id: string; text: string; engine: string;
      sources: { entity: string; id: string; display: string }[];
      recordsRead: { kind: string; id: string; display: string; fields: { code: string; value: string | number | boolean | null }[] }[];
    }>;
    answerConnectThread(auth: AuthContext, body: { thread_id: string; question: string; project_id?: string; portfolio_id?: string }): Promise<{ written: boolean; reason?: string; id?: string }>;
  } | null> {
    if (!this.moduleRef) return null;
    try {
      const spec = "../ask/ask.service";
      const mod = (await import(spec).catch(() => null)) as { AskService?: unknown } | null;
      if (!mod?.AskService) return null;
      const found = this.moduleRef.get(mod.AskService as never, { strict: false }) as { answerQuestion?: unknown; answerConnectThread?: unknown } | undefined;
      return found?.answerQuestion ? (found as never) : null;
    } catch {
      return null;
    }
  }

  /** True only while the independent Ask module is present and resolvable in this installation. */
  async available(): Promise<boolean> {
    return (await this.askModule()) !== null;
  }

  /** Connect Ask threads are answered by the Ask module, never by AI directly. */
  async answerConnectThread(auth: AuthContext, body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    const b = parse(
      z.object({ thread_id: z.string().uuid(), question: z.string().trim().min(1).max(ASK_MAX_QUESTION_CHARS), project_id: z.string().uuid().optional(), portfolio_id: z.string().uuid().optional() }).strict(),
      body,
    );
    // PMO39 membership-first on the delegation door too, before the bridge.
    if (b.project_id) await this.assertProjectScope(b.project_id);
    if (b.portfolio_id) await this.assertPortfolioScope(b.portfolio_id);
    const ask = await this.askModule();
    if (!ask?.answerConnectThread) return { written: false, reason: "ask_module_not_merged" };
    return ask.answerConnectThread(auth, b);
  }

  private async memoryCfg(): Promise<MemoryCfg> {
    const rows = await this.db.tx.$queryRaw<{ c: { memory?: MemoryCfg } }[]>(Prisma.sql`SELECT ai_cfg() AS c`);
    return rows[0]?.c?.memory ?? {};
  }

  /** Validates the envelope against the settings cap and re-reads the selection as the caller: only visible
   *  records stay in the state (forged or hidden ids are dropped without a trace, QAL-03 / AT-QAL-03). */
  private async verifiedContext(ctx: AskContext | undefined, mem: MemoryCfg): Promise<{ context?: AskContext; selected: AiRecordView[] }> {
    if (!ctx) return { selected: [] };
    const cap = mem.context_max_selection ?? 100;
    if (ctx.selection.length > cap) {
      throw problems.validation(
        [{ path: "/context/selection", code: "too_long", message: `At most ${cap} selected records in the ask context.` }],
        `The ask context holds at most ${cap} selected records.`,
      );
    }
    if (ctx.period && ctx.period.from > ctx.period.to) {
      throw problems.validation([{ path: "/context/period", code: "invalid", message: "The period starts before it ends." }]);
    }
    const selected = ctx.selection.length ? await this.reader.visibleRecords(ctx.selection) : [];
    const visible = new Set(selected.map((r) => `${r.kind}:${r.id}`));
    return { context: { ...ctx, selection: ctx.selection.filter((s) => visible.has(`${s.kind}:${s.id}`)) }, selected };
  }

  /** PMO39: the named project exists and the caller is a member (or System Admin), else the one 403. */
  private async assertProjectScope(projectId: string): Promise<void> {
    await assertAskProjectScope(this.db.tx, projectId);
  }

  /** PMO39: keep only the records that belong to the project (global kinds never pass). */
  private async scopeToProject<T extends { kind: string; id: string }>(projectId: string, records: T[]): Promise<T[]> {
    if (!records.length) return records;
    return filterToAskProjectScope(records, await askProjectRecordKeys(this.db.tx, projectId, records));
  }

  /** The named portfolio exists and the caller is a member (or System Admin), else the one 403. */
  private async assertPortfolioScope(portfolioId: string): Promise<void> {
    await assertAskPortfolioScope(this.db.tx, portfolioId);
  }

  /** Keep only the records that belong to the portfolio (global kinds and other portfolios never pass). */
  private async scopeToPortfolio<T extends { kind: string; id: string }>(portfolioId: string, records: T[]): Promise<T[]> {
    if (!records.length) return records;
    return filterToAskPortfolioScope(records, await askPortfolioRecordKeys(this.db.tx, portfolioId, records));
  }

  /** AI-11.01: approved simulation training modules for the caller, behind
   * the same ask gate (mode, ask switch, ai view right). Correct options
   * never leave the server; grading is server-side only. */
  async trainingModules() {
    await this.askGate();
    return {
      items: TRAINING_CATALOG.map((m) => publicTrainingModule(m, "learner")).filter((m) => m !== null),
    };
  }

  /** AI-11.01: grade one simulation quiz for the caller and return the
   * caller's own completion state for that module. No production record is
   * read or written; progress visibility stays with the learner here. */
  async gradeTraining(auth: AuthContext, body: unknown) {
    const b = parse(trainingGradeBody, body);
    await this.askGate();
    const module = TRAINING_CATALOG.find((m) => m.moduleId === b.module_id);
    if (!module || !trainingServeGate(module, "learner").servable) {
      throw problems.validation(
        [{ path: "/module_id", code: "unknown_module", message: "Unknown training module." }],
        "Unknown training module.",
      );
    }
    const result = gradeTrainingQuiz(module, b.answers);
    const progress = trainingProgress(auth.user.id, [{ moduleId: result.moduleId, passed: result.passed }]);
    return {
      module_id: result.moduleId,
      content_version: result.contentVersion,
      answered: result.answered,
      correct: result.correct,
      score_percent: result.scorePercent,
      passed: result.passed,
      completed_module_ids: progress.completedModuleIds,
    };
  }

  /**
   * The ask gate, checked before every path, clarification included: AI mode not off, the AI ask
   * feature switch on, the ai view right, AND the independent Ask module switch (ask.features)
   * on - turning Ask off in Settings > Ask stops POST /ai/ask too, not only the panel. Returns
   * the ask.features in force so the daily cap, question cap and audit follow the same settings
   * as POST /ask.
   */
  private async askGate(): Promise<AskCaps> {
    const rows = await this.db.tx.$queryRaw<{ access: string; ask: boolean; can: boolean; f: Record<string, unknown> }[]>(
      Prisma.sql`SELECT ai_cfg() ->> 'access' AS access, coalesce((ai_cfg() -> 'features' ->> 'ask')::boolean, false) AS ask,
                        public.app_has_permission(public.app_actor(), 'ai', 'view') AS can,
                        public.ask_features() AS f`,
    );
    const g = rows[0];
    if (!g || g.access === "off" || !g.ask || !g.can) throw problems.forbidden("action_forbidden", "This AI feature is switched off.");
    const caps = resolveAskCaps(g.f);
    assertAskEnabled(caps);
    return caps;
  }

  /** The one Ask daily cap (ask.features.daily_questions_per_user; 0 = unlimited), counted on the
   *  ask_query audit rows both Ask doors write, so neither door can bypass the other's count. */
  private async checkDailyCap(caps: AskCaps): Promise<void> {
    if (caps.daily_questions_per_user <= 0) return;
    const rows = await this.db.tx.$queryRaw<{ used: number }[]>(Prisma.sql`SELECT public.ask_questions_today() AS used`);
    assertDailyCap(caps, Number(rows[0]?.used ?? 0));
  }

  /** One ask_query audit row per answered question (the daily-cap counter), the same row POST /ask
   *  writes; the question text rides only while audit_all is on. Never breaks the answer. */
  private async auditAsk(caps: AskCaps, context: Record<string, unknown>): Promise<void> {
    try {
      const { engine, ...extra } = context;
      const ctx = askAuditContext(caps, "ai-ask", String(engine ?? "ai"), extra);
      await this.db.tx.$executeRaw(
        Prisma.sql`SELECT log_system_write('info'::text, 'api'::text, 'ask_query'::text, ${JSON.stringify(ctx)}::jsonb, public.app_actor(), ${null}::text)`,
      );
    } catch { /* audit failure must not break the answer */ }
  }

  /**
   * POST /ai/ask: this door keeps only its surface duties -- the AI gate,
   * session/memory, verified context envelope, clarification, semantic
   * ranking and the INT-02 bundle -- and delegates the answer itself to the
   * one Ask engine (AskService.answerQuestion over AiService.runFeature),
   * exactly as POST /ask and Connect Ask do. No second prompt, provider
   * call or citation rule lives here. While the Ask module is absent the
   * deterministic fallback answers plainly; a model is never called.
   * Read-only on domain records (Zero Direct Mutation): the only writes are
   * the ask_query audit row and this door's own session turn/state.
   */
  async ask(auth: AuthContext, body: unknown): Promise<AskAnswer> {
    const b = parse(askBody, body);
    // PMO39 membership-first: a project named in the envelope is proven
    // (project_members or System Admin, else the one 403) before the gate,
    // caps, session load, selection re-read, clarification or model call.
    // A non-member's selection is never read at all.
    if (b.context?.project_id) await this.assertProjectScope(b.context.project_id);
    if (b.context?.portfolio_id) await this.assertPortfolioScope(b.context.portfolio_id);
    // Item 131: external parties never reach this door either (the gateway
    // refusal in runFeature stays as the second line, before any model call).
    if (auth.state?.externalGuest || auth.state?.guest) assertAskInternalParty(["guest_access"]);
    await assertAskCallerInternal(this.db.tx);
    const askFeatures = await this.askGate();
    assertQuestionWithinCap(askFeatures, b.question);
    await this.checkDailyCap(askFeatures);
    // PLAN14-10: over the daily/monthly cost cap nothing is read and no
    // embedding or model runs on this door. The one engine still gets the
    // question (no records pre-read) so a deterministic intent answers for
    // free and anything else gets its sourced 'none' fallback.
    let capReached = false;
    try {
      await this.ai.assertCostHeadroom();
    } catch {
      capReached = true;
    }
    if (capReached) {
      const ask = await this.askModule();
      const answer = ask
        ? await ask.answerQuestion(auth, {
            question: b.question,
            records: b.records,
            context: (b.context?.project_id || b.context?.portfolio_id) ? { ...(b.context?.project_id ? { project_id: b.context.project_id } : {}), ...(b.context?.portfolio_id ? { portfolio_id: b.context.portfolio_id } : {}) } : null,
          }, undefined, true)
        : { id: "ask-none", engine: "none", sources: [] as { entity: string; id: string; display: string }[], recordsRead: [] as { kind: string; id: string; display: string; fields: { code: string; value: string | number | boolean | null }[] }[],
            text: "No sourced answer: the AI cost cap is reached, and no model was called for this question." };
      const sources: AiSource[] = answer.sources.map((x) => ({ entity: x.entity, id: x.id, display: x.display }));
      await this.auditAsk(askFeatures, { engine: answer.engine, question: b.question, sources: sources.length, ...(b.context?.project_id ? { project_id: b.context.project_id } : {}), ...(b.context?.portfolio_id ? { portfolio_id: b.context.portfolio_id } : {}) });
      return {
        id: null, text: answer.text, sources,
        bundle: buildBundle({
          requestId: null, answer: answer.text, records: [], state: {}, limit: 0, semantic: false,
          clarification: null, proposalsEnabled: false, hasSession: !!b.session_id,
        }),
      };
    }
    const tuning = await this.ai.askSettings();
    const mem = await this.memoryCfg();
    let session: AskSession | null = null;
    if (b.session_id) session = await this.getSession(b.session_id);
    const priorContext = (session?.state?.context ?? undefined) as AskContext | undefined;
    // PMO39: a scope carried only by the session's prior context is proven
    // before verifiedContext re-reads its selection; an envelope scope was
    // already proven above, before anything else ran.
    const projectId = (b.context ?? priorContext)?.project_id;
    if (projectId && !b.context?.project_id) await this.assertProjectScope(projectId);
    const portfolioId = (b.context ?? priorContext)?.portfolio_id;
    if (portfolioId && !b.context?.portfolio_id) await this.assertPortfolioScope(portfolioId);
    const verified = await this.verifiedContext(b.context ?? priorContext, mem);
    // The selection, the records read and the semantic hits are all
    // narrowed to that project before anything reaches the prompt.
    let context = verified.context;
    if (context && projectId) context = { ...context, selection: await this.scopeToProject(projectId, context.selection) };
    if (context && portfolioId) context = { ...context, selection: await this.scopeToPortfolio(portfolioId, context.selection) };
    let selected = verified.selected;
    if (projectId) selected = await this.scopeToProject(projectId, selected);
    if (portfolioId) selected = await this.scopeToPortfolio(portfolioId, selected);
    const state: Record<string, unknown> = { ...(session?.state ?? {}), ...(context ? { context } : {}) };
    if (b.clarification_answer) state.clarification_answer = b.clarification_answer;

    // ASK-03: ambiguity asks first - no model call, no stored turn, the options ride the bundle.
    const clarification = mem.clarification_enabled === false ? null : clarificationFor(b.question, context, b.clarification_answer);
    if (clarification) {
      if (session && context) await this.setState(session.id, { context });
      const text = context?.language === "ar" ? clarification.question_ar : clarification.question_en;
      return {
        id: null,
        text,
        sources: [],
        bundle: buildBundle({
          requestId: null, answer: text, records: [], context, state, limit: 0, semantic: false,
          clarification, proposalsEnabled: mem.proposals_enabled !== false, hasSession: !!session,
        }),
      };
    }

    const anchors = b.records ?? (selected.length ? selected.map((r) => ({ kind: r.kind, id: r.id })) : undefined);
    if (!tuning.allow_unanchored && !anchors?.length)
      throw problems.validation([{ path: "/records", code: "required", message: "Ask is set to anchored questions only." }]);
    const { records: read, max_records } = await this.reader.askRecords(anchors, b.question);
    let records = applyContext(read, context);
    if (b.semantic) {
      // 9735: the index never answers, it only ranks. Candidates are re-read through the reader as the caller (row
      // security, masks, hidden records dropped without a trace) and join the prompt like anchor records. Kinds without
      // a reader mapping (message/mail/calendar/dashboard have none at this head) are skipped here; they are only ever
      // ingested once their module lands with its re-read rule.
      const cfgRows = await this.db.tx.$queryRaw<{ c: { features?: Record<string, boolean> } }[]>(Prisma.sql`SELECT ai_cfg() AS c`);
      if (cfgRows[0]?.c?.features?.semantic_index) {
        const vector = await this.ai.runEmbeddings(b.question);
        const hits = await this.db.tx.$queryRaw<{ source_kind: string; source_id: string; score: number }[]>(
          Prisma.sql`SELECT * FROM ai_semantic_search(${`[${vector.join(",")}]`}::vector, ${["document"]}::text[], ${null}::int)`,
        );
        const semRows = await this.db.tx.$queryRaw<{ s: { min_score?: number; max_candidates?: number } }[]>(Prisma.sql`SELECT ai_semantic_cfg() AS s`);
        const minScore = semRows[0]?.s?.min_score ?? 0;
        const seen = new Set(records.map((r) => `${r.kind}:${r.id}`));
        for (const h of hits) {
          if (records.length >= (semRows[0]?.s?.max_candidates ?? 20)) break;
          if (h.score < minScore || seen.has(`document:${h.source_id}`)) continue;
          // No documents scope (or a hidden document) skips the hit silently: ranking never reveals existence.
          const opened = await this.reader.openRecords([{ kind: "document", id: h.source_id }]).then((r) => r.records).catch(() => []);
          for (const o of opened) {
            if (seen.has(`${o.kind}:${o.id}`)) continue;
            seen.add(`${o.kind}:${o.id}`);
            records.push(o);
          }
        }
      }
    }
    // The ai.config.ask scope_kinds allowlist and max_records cap bind in the
    // one engine, on exactly these pre-read records; project scope binds here
    // before delegation and again inside the engine's membership proof.
    if (projectId) records = await this.scopeToProject(projectId, records);
    if (portfolioId) records = await this.scopeToPortfolio(portfolioId, records);

    const extraPromptLines: string[] = [];
    if (context) {
      extraPromptLines.push(`Dialogue state (server-verified): surface=${context.surface} filters=${JSON.stringify(context.filters)} period=${context.period ? `${context.period.from}..${context.period.to}` : "none"} selected=${context.selection.length}.`);
    }
    if (b.clarification_answer) extraPromptLines.push(`The user clarified: ${b.clarification_answer}.`);
    // Item 81: while citation enforcement is on, the model must mark every
    // record fact [record:<id>]; the server verifies the markers afterwards.
    const cite81 = this.registry81 ? (await this.registry81.settings()).enabled : false;
    if (cite81) extraPromptLines.push(citationInstruction());

    const history: { role: "question" | "answer"; text: string }[] = [];
    if (session) {
      let budget = mem.context_chars ?? MEMORY_BUDGET;
      const turns: AskTurn[] = [];
      for (const t of [...session.turns].reverse().slice(0, mem.context_turns ?? MEMORY_TURNS)) {
        const cost = t.question.length + t.answer.length;
        if (cost > budget) break;
        budget -= cost;
        turns.unshift(t);
      }
      for (const t of turns) history.push({ role: "question", text: t.question }, { role: "answer", text: t.answer });
    }

    const ask = await this.askModule();
    if (!ask) {
      // Deterministic fallback: no Ask engine, no model call, plain refusal.
      const text = "No sourced answer: the Ask engine is not available, and no model was called for this question.";
      await this.auditAsk(askFeatures, { engine: "none", question: b.question, sources: 0, ...(projectId ? { project_id: projectId } : {}), ...(portfolioId ? { portfolio_id: portfolioId } : {}) });
      return {
        id: null, text, sources: [],
        bundle: buildBundle({
          requestId: null, answer: text, records: [], context, state, limit: 0, semantic: false,
          clarification: null, proposalsEnabled: mem.proposals_enabled !== false, hasSession: !!session,
        }),
      };
    }
    // countedAlready: this door checked the daily cap above and writes the
    // one counting ask_query row below; the engine's answer row is marked
    // cap_counted:false, so the allowance is spent exactly once (Connect
    // Ask pattern). The engine re-proves project membership, applies the
    // deterministic branch, cost-cap fallback, redaction and citations.
    const answer = await ask.answerQuestion(auth, {
      question: b.question,
      records: anchors,
      preReadRecords: records.map((r) => ({
        kind: r.kind, id: r.id, display: r.display,
        fields: r.fields.map((f) => ({ code: f.code, value: f.value ?? null })),
      })),
      extraPromptLines,
      context: {
        ...(context?.surface ? { surface: context.surface } : {}),
        ...(projectId ? { project_id: projectId } : {}),
        ...(portfolioId ? { portfolio_id: portfolioId } : {}),
      },
      history,
    }, undefined, true);
    const answerText = answer.text;
    const recordsRead = answer.recordsRead;
    // Item 81: verify citations against exactly the records the engine read,
    // persist cited_records/review flag linked to the run + audit, and block
    // the answer in reject mode. Inert (null) while the flag is OFF, and on
    // deterministic/fallback answers, which name no model run.
    const verdict81 = this.registry81 && answer.engine === "ai"
      ? await this.registry81.verifyAnswer(null, answer.id, answerText,
          recordsRead.map((x) => ({ kind: x.kind, id: x.id, display: x.display })))
      : null;
    this.registry81?.assertDeliverable(verdict81);
    const sources: AiSource[] = recordsRead.length
      ? recordsRead.map((x) => ({ entity: x.kind, id: x.id, display: x.display }))
      : answer.sources.map((x) => ({ entity: x.entity, id: x.id, display: x.display }));
    await this.auditAsk(askFeatures, { engine: answer.engine, question: b.question, sources: sources.length, ...(answer.engine === "ai" ? { call_id: answer.id } : {}), ...(projectId ? { project_id: projectId } : {}), ...(portfolioId ? { portfolio_id: portfolioId } : {}) });
    if (session) {
      if (context || b.clarification_answer) {
        await this.setState(session.id, { ...(context ? { context } : {}), ...(b.clarification_answer ? { clarification_answer: b.clarification_answer } : {}) });
      }
      if (answer.engine === "ai") {
        // The redact[] list is applied to the stored question and answer, the same pass the outgoing prompt gets.
        const cfgRows = await this.db.tx.$queryRaw<{ c: { redact?: string[] } }[]>(Prisma.sql`SELECT ai_cfg() AS c`);
        const redact = cfgRows[0]?.c?.redact ?? [];
        await this.db.tx.$queryRaw(
          Prisma.sql`SELECT ai_ask_turn_append(${session.id}::uuid, ${redactText(b.question, redact)}::text, ${redactText(answerText, redact)}::text, ${JSON.stringify(sources)}::jsonb, ${answer.id}::uuid) AS seq`,
        );
        const fresh = await this.getSession(session.id);
        Object.assign(state, fresh.state ?? {});
      }
    }
    return {
      id: answer.engine === "ai" ? answer.id : null,
      text: answerText,
      sources,
      ...(verdict81 ? { citations81: verdict81 } : {}),
      bundle: buildBundle({
        requestId: answer.engine === "ai" ? answer.id : null, answer: answerText,
        records: recordsRead as unknown as AiRecordView[], context, state, limit: max_records, semantic: false,
        clarification: null, proposalsEnabled: mem.proposals_enabled !== false, hasSession: !!session,
      }),
    };
  }

  /** Converts the session's answer into a proposed task / report / decision (proposal only, audited; the real
   *  creation or decision stays with its own domain door, permission and approval). */
  async convert(body: unknown): Promise<{ proposal: Record<string, unknown>; execution_status: "proposed"; can_execute: false }> {
    const b = parse(convertBody, body);
    const mem = await this.memoryCfg();
    if (mem.proposals_enabled === false) throw problems.forbidden("action_forbidden", "Ask proposals are switched off.");
    const rows = await this.db.tx.$queryRaw<{ p: Record<string, unknown> }[]>(
      Prisma.sql`SELECT ai_ask_proposal_add(${b.session_id}::uuid, ${b.kind}::text, ${b.title}::text, ${b.note ?? ""}::text) AS p`,
    );
    return { proposal: rows[0]!.p, execution_status: "proposed", can_execute: false };
  }

  private async setState(id: string, patch: Record<string, unknown>): Promise<void> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT ai_ask_session_state_set(${id}::uuid, ${JSON.stringify(patch)}::jsonb) AS s`);
  }

  /** Opens a session (owner: the caller; the 21st live session expires the caller's oldest). An optional context
   *  envelope is validated, re-read as the caller and stored as the visible starting state. */
  async createSession(body?: unknown): Promise<AskSessionSummary> {
    const b = body === undefined || body === null || (typeof body === "object" && Object.keys(body as object).length === 0)
      ? {} : parse(sessionCreateBody, body);
    // PMO39 membership-first: a scoped starting context is proven before a
    // session is created or its selection is re-read/stored.
    if (b.context?.project_id) await this.assertProjectScope(b.context.project_id);
    if (b.context?.portfolio_id) await this.assertPortfolioScope(b.context.portfolio_id);
    const rows = await this.db.tx.$queryRaw<{ s: AskSessionSummary }[]>(Prisma.sql`SELECT ai_ask_session_create() AS s`);
    const s = rows[0]!.s;
    if (b.context) {
      const { context } = await this.verifiedContext(b.context, await this.memoryCfg());
      if (context) {
        await this.setState(s.id, { context });
        s.state = { ...(s.state ?? {}), context };
      }
    }
    return s;
  }

  /** The caller's live sessions, newest first. */
  async listSessions(): Promise<AskSessionSummary[]> {
    const rows = await this.db.tx.$queryRaw<{ s: AskSessionSummary[] }[]>(Prisma.sql`SELECT ai_ask_session_list() AS s`);
    return rows[0]?.s ?? [];
  }

  /** One session with its turns (owner only; anyone else gets the door's 404). */
  async getSession(id: string): Promise<AskSession> {
    const rows = await this.db.tx.$queryRaw<{ s: AskSession }[]>(Prisma.sql`SELECT ai_ask_session_get(${id}::uuid) AS s`);
    return rows[0]!.s;
  }

  /** Renames the caller's own live session (owner only; anyone else gets the door's 404). */
  async renameSession(id: string, body: unknown): Promise<AskSessionSummary> {
    const b = parse(z.object({ title: z.string().trim().min(1).max(120) }).strict(), body);
    const rows = await this.db.tx.$queryRaw<{ s: AskSessionSummary }[]>(Prisma.sql`SELECT ai_ask_session_rename(${id}::uuid, ${b.title}::text) AS s`);
    return rows[0]!.s;
  }

  /** Deletes the caller's own session (no reason; personal working data). */
  async deleteSession(id: string): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_ask_session_delete(${id}::uuid)`);
  }
}
