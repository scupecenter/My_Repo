import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, HttpCode } from '@nestjs/common';
import { ExternalCall } from '../common/decorators';
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { AiAskService } from "./ai-ask.service";
import type { AskAnswer, AskSession, AskSessionSummary } from "./ai-ask.service";

/** Contract 0.15.9588: POST /ai/ask - the free-form ask over the AI record reader; the answer cites the records read; every call is audited (ai_calls).
 *  Contract 0.15.9734: ask memory - sessions for follow-up questions (owner-only, 24-hour expiry, switch off by default),
 *  structured visible dialogue state (server-verified context envelope), clarification instead of guessing, the unified
 *  INT-02 result bundle on every answer, and POST /ai/ask/convert to a proposed task / report / decision (proposal only).
 *  Union with main: GET /ai/ask/availability (the one Ask entry gate) and POST /ai/ask/connect-thread
 *  (delegated to the Ask module) stay exactly as main has them; the session/semantic doors above are
 *  the memory/semantic carrier delta grafted onto that structure. */
@Controller()
export class AiAskController {
  constructor(private readonly svc: AiAskService) {}

  @ExternalCall()
  @Post("ai/ask")
  @HttpCode(200)
  async ask(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AskAnswer> {
    return this.svc.ask(auth, body);
  }

  @Post("ai/ask/convert")
  @HttpCode(200)
  async convert(@Body() body: unknown): Promise<{ proposal: Record<string, unknown>; execution_status: "proposed" }> {
    return this.svc.convert(body);
  }

  @Post("ai/ask/sessions")
  @HttpCode(200)
  async createSession(@Body() body: unknown): Promise<AskSessionSummary> {
    return this.svc.createSession(body);
  }

  @Get("ai/ask/sessions")
  async listSessions(): Promise<AskSessionSummary[]> {
    return this.svc.listSessions();
  }

  @Get("ai/ask/sessions/:sessionId")
  async getSession(@Param("sessionId", ParseUUIDPipe) sessionId: string): Promise<AskSession> {
    return this.svc.getSession(sessionId);
  }

  @Patch("ai/ask/sessions/:sessionId")
  @HttpCode(200)
  async renameSession(@Param("sessionId", ParseUUIDPipe) sessionId: string, @Body() body: unknown): Promise<AskSessionSummary> {
    return this.svc.renameSession(sessionId, body);
  }

  @Delete("ai/ask/sessions/:sessionId")
  async deleteSession(@Param("sessionId", ParseUUIDPipe) sessionId: string): Promise<{ ok: true }> {
    await this.svc.deleteSession(sessionId);
    return { ok: true };
  }

  /** GET /ai/training/modules: AI-11.01 approved simulation training catalogue (ask gate; no correct options). */
  @Get("ai/training/modules")
  async trainingModules() {
    return this.svc.trainingModules();
  }

  /** POST /ai/training/grade: server-side grading of one simulation quiz for the caller. */
  @Post("ai/training/grade")
  @HttpCode(200)
  async gradeTraining(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.gradeTraining(auth, body);
  }

  /** GET /ai/ask/availability: whether the independent Ask module is present in this installation,
   * so no Ask entry is ever shown for a door that would only answer 503. Never fails for absence. */
  @Get("ai/ask/availability")
  async availability(): Promise<{ available: boolean }> {
    return { available: await this.svc.available() };
  }

  /** POST /ai/ask/connect-thread: delegated to the Ask module's answerConnectThread. */
  @ExternalCall()
  @Post("ai/ask/connect-thread")
  @HttpCode(200)
  async connectThread(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    return this.svc.answerConnectThread(auth, body);
  }
}
