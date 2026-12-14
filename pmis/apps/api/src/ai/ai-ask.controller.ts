import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common";
import { AiAskService } from "./ai-ask.service";
import type { AiSource } from "./ai-features.service";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";

/**
 * Contract 0.15.9588, delegating since AI/Ask independence: POST /ai/ask forwards to the
 * independent Ask module (its switch/settings/caps/audit govern); AI holds no ask logic.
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

  @Post("ai/ask")
  @HttpCode(200)
  async ask(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ id: string; text: string; sources: (AiSource & { href?: string })[] }> {
    return this.svc.ask(auth, body);
  }

  /** POST /ai/ask/connect-thread: delegated to the Ask module's answerConnectThread. */
  @Post("ai/ask/connect-thread")
  @HttpCode(200)
  async connectThread(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    return this.svc.answerConnectThread(auth, body);
  }
}
