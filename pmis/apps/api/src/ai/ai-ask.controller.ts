import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, HttpCode } from '@nestjs/common';
import { AiAskService } from "./ai-ask.service";
import type { AiSource } from "./ai-features.service";
import type { AskSession, AskSessionSummary } from "./ai-ask.service";

/** Contract 0.15.9588: POST /ai/ask - the free-form ask over the AI record reader; the answer cites the records read; every call is audited (ai_calls).
 *  Contract 0.15.9734: ask memory - sessions for follow-up questions (owner-only, 24-hour expiry, switch off by default). */
@Controller()
export class AiAskController {
  constructor(private readonly svc: AiAskService) {}

  @Post("ai/ask")
  @HttpCode(200)
  async ask(@Body() body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    return this.svc.ask(body);
  }

  @Post("ai/ask/sessions")
  @HttpCode(200)
  async createSession(): Promise<AskSessionSummary> {
    return this.svc.createSession();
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
}
