import { Injectable, Optional } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { z } from "zod";
import { parse } from "../common/zod";
import type { AuthContext } from "../auth/auth.types";

interface AskModuleService {
  answerQuestion?: unknown;
  answerConnectThread(
    auth: AuthContext,
    body: { thread_id: string; question: string },
  ): Promise<{ written: boolean; reason?: string; id?: string }>;
}

/**
 * Deprecated delegating surface (AI/Ask independence, 2026-12-12): AI is the independent
 * engine/governance system and Ask is the independent module that owns asking — its switch,
 * settings, caps, deterministic intents, audit and citation verification. This service holds
 * NO ask logic, settings or caps of its own, and no parallel answer door:
 * questions run through the one Ask panel and POST /ask (context, history,
 * threads). This service only answers availability for the one Ask entry and
 * forwards Connect Ask threads to the Ask module through a guarded dynamic
 * import. Ask consumes AI through its one AiInterface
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
