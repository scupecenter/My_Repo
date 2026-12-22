import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { AiService } from "./ai.service";

/** Contract 0.15.1661 (migration 1661): GET and PUT /settings/ai (the AI connection, access off by default: no read, no write), PUT /settings/ai/key (one provider key per provider, write-only), GET /settings/ai/calls (the per-use audit). Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic (the semantic index's per-source doors and chunking knobs). */
@Controller()
export class AiController {
  constructor(private readonly svc: AiService) {}

  @Post("ai/feedback")
  @HttpCode(200)
  async feedback(@Body() body: unknown) {
    return this.svc.feedback(body);
  }

}
