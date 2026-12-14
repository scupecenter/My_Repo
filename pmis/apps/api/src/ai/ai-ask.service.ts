import { Injectable, Optional } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { z } from "zod";
import { parse } from "../common/zod";
import { ProblemException } from "../common/problem";
import type { AuthContext } from "../auth/auth.types";
import { kindParam } from "./ai-reader.service";
import type { AiSource } from "./ai-features.service";

const askBody = z
  .object({
    question: z.string().trim().min(1).max(2000),
    records: z.array(z.object({ kind: kindParam, id: z.string().max(64) }).strict()).min(1).max(10000).optional(),
  })
  .strict();

interface AskModuleService {
  answerQuestion(
    auth: AuthContext,
    input: { question: string; records?: { kind: string; id: string }[] },
  ): Promise<{ id: string; text: string; sources: (AiSource & { href?: string })[]; caps?: unknown }>;
  answerConnectThread(
    auth: AuthContext,
    body: { thread_id: string; question: string },
  ): Promise<{ written: boolean; reason?: string; id?: string }>;
}

/**
 * Deprecated delegating surface (AI/Ask independence, 2026-12-12): AI is the independent
 * engine/governance system and Ask is the independent module that owns asking — its switch,
 * settings, caps, deterministic intents, audit and citation verification. This service holds
 * NO ask logic, settings or caps of its own (the former tier-0 deterministic path, which
 * answered while the ask switch was off with no audit or cap, is removed with it): it only
 * forwards to the Ask module through a guarded dynamic import, and refuses plainly while
 * that carrier has not merged. Ask consumes AI through its one AiInterface
 * (AiService.runFeature/askSettings + the record reader).
 */
@Injectable()
export class AiAskService {
  constructor(@Optional() private readonly moduleRef?: ModuleRef) {}

  private async askModule(): Promise<AskModuleService | null> {
    if (!this.moduleRef) return null;
    try {
      const spec = "../ask/ask.service";
      const mod = (await import(spec).catch(() => null)) as { AskService?: unknown } | null;
      if (!mod?.AskService) return null;
      const svc = this.moduleRef.get(mod.AskService as never, { strict: false }) as AskModuleService | undefined;
      return svc?.answerQuestion ? svc : null;
    } catch {
      return null;
    }
  }

  /** True only while the independent Ask module is present and resolvable in this installation. */
  async available(): Promise<boolean> {
    return (await this.askModule()) !== null;
  }

  async ask(auth: AuthContext, body: unknown): Promise<{ id: string; text: string; sources: (AiSource & { href?: string })[]; caps?: unknown }> {
    const b = parse(askBody, body);
    const ask = await this.askModule();
    if (!ask) {
      throw new ProblemException(503, "internal_error", {
        detail: "Ask is a separate module and is not available in this installation yet.",
      });
    }
    return ask.answerQuestion(auth, { question: b.question, records: b.records });
  }

  /** Connect Ask threads are answered by the Ask module, never by AI directly. */
  async answerConnectThread(auth: AuthContext, body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    const b = parse(
      z.object({ thread_id: z.string().uuid(), question: z.string().trim().min(1).max(2000) }).strict(),
      body,
    );
    const ask = await this.askModule();
    if (!ask?.answerConnectThread) return { written: false, reason: "ask_module_not_merged" };
    return ask.answerConnectThread(auth, b);
  }
}
