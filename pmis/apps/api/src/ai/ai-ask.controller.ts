import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common";
import { AiAskService } from "./ai-ask.service";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";

/**
 * Contract 0.15.9588/0.15.9940, delegating since AI/Ask independence. There is
 * no parallel answer door here: questions go through the one Ask panel and
 * POST /ask (visible context envelope, history and Connect threads). AI keeps
 * only the availability gate for the one Ask entry and the Connect-thread
 * bridge into the Ask module.
 */
@Controller()
export class AiAskController {
  constructor(private readonly svc: AiAskService) {}

  /** GET /ai/ask/availability: whether the independent Ask module is present in this installation,
   * so no Ask entry is ever shown for a door that would only answer 503. Never fails for absence. */
  @Get("ai/ask/availability")
  async availability(): Promise<{ available: boolean }> {
    return { available: await this.svc.available() };
  }

  /** POST /ai/ask/connect-thread: delegated to the Ask module's answerConnectThread. */
  @Post("ai/ask/connect-thread")
  @HttpCode(200)
  async connectThread(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    return this.svc.answerConnectThread(auth, body);
  }
}
