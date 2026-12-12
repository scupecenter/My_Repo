import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { AiAskService } from "./ai-ask.service";
import type { AiSource } from "./ai-features.service";

/** Contract 0.15.9588: POST /ai/ask - the free-form ask over the AI record reader; the answer cites the records read; every call is audited (ai_calls). */
@Controller()
export class AiAskController {
  constructor(private readonly svc: AiAskService) {}

  @Post("ai/ask")
  @HttpCode(200)
  async ask(@Body() body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    return this.svc.ask(body);
  }
}
