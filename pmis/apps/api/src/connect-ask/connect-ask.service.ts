import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { FeatureSettingsService } from '../platform/feature-settings.service';
import { callAskBridge, type AskBridgeFn, type AskBridgeResult } from './connect-ask-bridge';
import { ASK_DOORS, ASK_MAX_QUESTION_CHARS, askAuditContext, assertAskEnabled, assertDailyCap, assertQuestionWithinCap, resolveAskCaps, type AskCaps } from '../ask/ask-contract';
import { assertAskCallerInternal, assertAskProjectScope, resolveAskPortfolioId } from '../db/db-call.service';
import { askCapabilityGateRefusal, normalizeGovernance } from '../ai/ai-governance';

/** 8080 (design docs/spec/connect-ask.md): the Connect Ask surface consumer. Read-only, per-person and private,
 * audited; asking itself belongs to the independent Ask module (its switch/settings/caps govern; the surface
 * settings here hold only retention, sharing and module scope, with enabled/daily as fallback while Ask is
 * absent). After ask_ask queues a question this surface calls AskService.answerConnectThread guarded. */

const askBody = z.object({
  thread_id: uuidSchema.nullish(),
  question: z.string().trim().min(1).max(ASK_MAX_QUESTION_CHARS),
  /** PMO39: scope this question to one project the caller is a member of. */
  project_id: uuidSchema.optional(),
  /** Item 131: scope this question to one portfolio the caller belongs to (audited). */
  portfolio_id: uuidSchema.optional(),
}).strict();

const shareBody = z.object({
  message_id: uuidSchema,
  target_thread_id: uuidSchema,
}).strict();

export interface AskMessageDto {
  id: string;
  role: 'question' | 'answer';
  body: string;
  citations: { href: string; label: string }[];
  created_at: Date;
}

@Injectable()
export class ConnectAskService extends FeatureSettingsService {
  constructor(
    db: DbService,
    stepUp: StepUpService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    super(db, stepUp, {
      stateSql: Prisma.sql`SELECT connect_ask_state() AS r`,
      saveSql: (value, reason, etag) =>
        Prisma.sql`SELECT admin_set_connect_ask(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`,
    });
  }

  /** The Ask module's bridge, when that carrier has merged: AskService is loaded by name so this
   * surface compiles and runs unchanged while Ask is absent (guarded written:false). The bridge
   * target is the Ask module, never the AI engine directly. */
  private async bridgeFn(): Promise<AskBridgeFn | null> {
    if (!this.moduleRef) return null;
    const spec = '../ask/ask.service';
    const mod = (await import(spec).catch((err: unknown) => { new Logger('ConnectAsk').warn(`ask bridge module unavailable: ${err instanceof Error ? err.name : 'unknown'}`); return null; })) as { AskService?: unknown } | null;
    if (!mod?.AskService) return null;
    try {
      const svc = this.moduleRef.get(mod.AskService as never, { strict: false }) as
        | { answerConnectThread?: AskBridgeFn }
        | undefined;
      return svc?.answerConnectThread ? svc.answerConnectThread.bind(svc) : null;
    } catch {
      return null;
    }
  }

  /** Call the bridge inside a savepoint: a bridge failure (including a database
   * error that would poison the request transaction) never takes the queued
   * question down with it. */
  private async answerViaBridge(auth: AuthContext, threadId: string, question: string, projectId?: string, portfolioId?: string): Promise<AskBridgeResult> {
    const run = () => callAskBridge(() => this.bridgeFn(), auth, threadId, question, projectId, portfolioId);
    if (!this.db.inRequestTx) return run();
    await this.db.tx.$executeRaw`SAVEPOINT ask_bridge`;
    const answer = await run();
    if (!answer.written) {
      try {
        await this.db.tx.$queryRaw`SELECT 1 AS ok`;
      } catch {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT ask_bridge`.catch((err: unknown) => new Logger('ConnectAsk').warn(`ask_bridge rollback failed: ${err instanceof Error ? err.name : 'unknown'}`));
      }
    }
    await this.db.tx.$executeRaw`RELEASE SAVEPOINT ask_bridge`.catch((err: unknown) => new Logger('ConnectAsk').warn(`ask_bridge release failed: ${err instanceof Error ? err.name : 'unknown'}`));
    return answer;
  }

  /** The Ask switch, the caps and the module scope, for the top-bar button and the panel (8080; 403-free). */
  async features(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_ask() AS f`;
      // Connect Ask is off by default and needs its own explicit enable (decision 551):
      // the shared Ask switch alone never opens this surface.
      const own = await this.connectAskOwnEnabled();
      return { ...rows[0]!.f, enabled: rows[0]!.f.enabled === true && own, doors: ASK_DOORS };
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Settings > Connect > Ask (8080): the whole shape with version, for admins. */
  settingsState(): Promise<Record<string, unknown>> {
    return this.featureState();
  }

  /** The one Ask contract on this door too (TEST2-36): the same switch and question cap as
   * POST /ask and POST /ai/ask, checked before queueing. The daily allowance is enforced by
   * ask_ask itself (its 422 refusal) counting the shared ask_query rows, so this door never
   * pre-checks it into a second, different refusal. While the Ask module is absent the
   * surface keeps its fallback behaviour and this check is skipped. */
  /** The surface's own stored switch (connect.features.ask), default false. */
  private async connectAskOwnEnabled(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ v: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT value AS v FROM public.settings WHERE key = 'connect.features.ask'`);
    return rows[0]?.v?.enabled === true;
  }

  private async assertContract(question: string): Promise<AskCaps | null> {
    if (!(await this.connectAskOwnEnabled()))
      throw new ProblemException(403, 'action_forbidden', { detail: 'Connect Ask is off. An administrator can turn it on in Settings > Connect > Ask.' });
    const present = await this.db.tx.$queryRaw<{ present: boolean }[]>(
      Prisma.sql`SELECT to_regprocedure('public.ask_features()') IS NOT NULL AS present`);
    if (!present[0]?.present) return null;
    const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT public.ask_features() AS f`;
    const caps = resolveAskCaps(rows[0]?.f);
    assertAskEnabled(caps);
    assertQuestionWithinCap(caps, question);
    if (caps.daily_questions_per_user > 0) {
      const used = await this.db.tx.$queryRaw<{ used: number }[]>(Prisma.sql`SELECT public.ask_questions_today() AS used`);
      assertDailyCap(caps, Number(used[0]?.used ?? 0));
    }
    return caps;
  }

  /** One ask_query audit row per queued question (the shared daily-cap counter), the same row
   *  POST /ask and POST /ai/ask write, so asking here spends the same allowance. Never breaks
   *  the queued question. */
  private async auditAsk(caps: AskCaps, question: string, projectId?: string, portfolioId?: string | null): Promise<void> {
    try {
      // PMO39: a scoped queued question's audit row carries its project_id,
      // the same scope the answer row carries (kept even audit_all=false).
      const ctx = askAuditContext(caps, 'connect-ask', 'connect', { question, portfolio_id: portfolioId ?? null, ...(projectId ? { project_id: projectId } : {}) });
      await this.db.tx.$executeRaw(
        Prisma.sql`SELECT log_system_write('info'::text, 'api'::text, 'ask_query'::text, ${JSON.stringify(ctx)}::jsonb, public.app_actor(), ${null}::text)`,
      );
    } catch { /* audit failure must not break the queued question */ }
  }

  /** Queue a question (8080): a NULL thread opens a new conversation. The door refuses while off, over the daily cap,
   * or past the asker's View scope with the design's plain sentence. The queued question is then handed to the one
   * AI engine through its bridge, guarded: the answer block reports written:false (with the reason) until the
   * engine carrier merges and an answer with citations is written; the question itself never fails on the bridge. */
  async ask(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(askBody, raw);
    // Item 131: external parties are refused before scope, contract checks
    // or queueing -- a contractor/vendor/guest question is never queued.
    // The capability registry gate runs on the same server-resolved roles
    // at the same entry, under this door's registered connect_ask entry and
    // before queueing, so a refused capability is the one 403 here too --
    // never a queued question answered written:false. Same gate as
    // POST /ask and POST /ai/ask; can_execute stays false (HITL).
    const roles = await assertAskCallerInternal(this.db.tx, auth);
    const pre = askCapabilityGateRefusal(null, 'connect-ask', null, roles);
    if (pre) throw new ProblemException(403, 'action_forbidden', { detail: pre });
    const cfgRows = await this.db.tx.$queryRaw<{ r: { governance?: unknown } | null }[]>(
      Prisma.sql`SELECT ai_cfg() AS r`);
    const refusal = askCapabilityGateRefusal(
      normalizeGovernance(cfgRows[0]?.r?.governance), 'connect-ask', null, roles);
    if (refusal) throw new ProblemException(403, 'action_forbidden', { detail: refusal });
    // Item 131: portfolio scope proven/derived before queueing; it rides
    // the queue audit row and the bridge to the one answer engine.
    const portfolioId = await resolveAskPortfolioId(this.db.tx, {
      project_id: b.project_id, portfolio_id: b.portfolio_id,
    });
    // PMO39: membership is checked before queueing, with the same refusal
    // as the other doors; the scope then rides the bridge to the answer.
    if (b.project_id) await assertAskProjectScope(this.db.tx, b.project_id);
    const caps = await this.assertContract(b.question);
    let queued: Record<string, unknown>;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT ask_ask(${b.thread_id ?? null}::uuid, ${b.question}::text) AS r`);
      queued = rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
    if (caps) await this.auditAsk(caps, b.question, b.project_id, portfolioId);
    const answer = await this.answerViaBridge(auth, String(queued.thread_id ?? ''), b.question, b.project_id, portfolioId ?? undefined);
    return { ...queued, can_execute: false, portfolio_id: portfolioId, answer };
  }

  /** The caller's own Ask conversations (8080). */
  async threads(): Promise<unknown[]> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown[] }[]>`SELECT ask_thread_list() AS r`;
      return rows[0]!.r ?? [];
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** The messages of one of the caller's own conversations (8080). Reads are row-security direct (per-person
   * private); a stranger's id is a 404 before any door. */
  async messages(auth: AuthContext, id: string): Promise<AskMessageDto[]> {
    const mine = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM ask_threads WHERE id = ${id}::uuid AND user_id = ${auth.user.id}::uuid`);
    if (mine.length === 0) throw problems.notFound();
    return this.db.tx.$queryRaw<AskMessageDto[]>(
      Prisma.sql`SELECT id, role, body, citations, created_at FROM ask_messages WHERE thread_id = ${id}::uuid ORDER BY created_at, CASE role WHEN 'question' THEN 0 ELSE 1 END, id`);
  }

  /** Delete one of the caller's own conversations (8080). */
  async drop(auth: AuthContext, id: string): Promise<void> {
    const mine = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM ask_threads WHERE id = ${id}::uuid AND user_id = ${auth.user.id}::uuid`);
    if (mine.length === 0) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ask_thread_drop(${id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Share an answer into a Connect thread the caller is in (8080): the answer's text plus its citations as labelled
   * links, through the ordinary msg_reply door (participant checks, archived/muted refusals and E2E handling included).
   * Needs the module on and allow_share_to_thread; the citations go as record links only when they name one — a plain
   * app link stays text. */
  async share(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(shareBody, raw);
    const f = (await this.features()) as { enabled?: boolean; allow_share_to_thread?: boolean };
    if (!f.enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Ask is off.' });
    if (f.allow_share_to_thread === false) throw new ProblemException(403, 'action_forbidden', { detail: 'Sharing answers into threads is off.' });
    const rows = await this.db.tx.$queryRaw<AskMessageDto[]>(
      Prisma.sql`SELECT m.id, m.role, m.body, m.citations, m.created_at FROM ask_messages m
                 JOIN ask_threads t ON t.id = m.thread_id
                 WHERE m.id = ${b.message_id}::uuid AND m.thread_id = ${id}::uuid AND t.user_id = ${auth.user.id}::uuid AND m.role = 'answer'`);
    if (rows.length === 0) throw problems.notFound();
    const answer = rows[0]!;
    const sources = (answer.citations ?? []).map((c) => `- ${c.label}: ${c.href}`).join('\n');
    const body = sources ? `${answer.body}\n\n${sources}` : answer.body;
    try {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT msg_reply(${b.target_thread_id}::uuid, ${body}::text, NULL::uuid[], NULL::uuid[], NULL::jsonb) AS id`);
      return { thread_id: b.target_thread_id, message_id: r[0]!.id };
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
}
