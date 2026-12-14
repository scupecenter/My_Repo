import { Body, Controller, HttpCode, Post } from "@nestjs/common";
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

  @Post("ai/ask")
  @HttpCode(200)
  @HttpCode(200)
  async ask(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ id: string; text: string; sources: (AiSource & { href?: string })[] }> {
    return this.svc.ask(auth, body);
  }

  /** POST /ai/ask/connect-thread: delegated to the Ask module's answerConnectThread. */
  @Post("ai/ask/connect-thread")
  @HttpCode(200)
  @HttpCode(200)
  async connectThread(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    return this.svc.answerConnectThread(auth, body);
  }
}
