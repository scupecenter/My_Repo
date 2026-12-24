import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { AiService } from "./ai.service";
import { AiRegistry81Service } from "./ai-registry81.service";

/** Contract 0.15.1661 (migration 1661): GET and PUT /settings/ai (the AI connection, access off by default: no read, no write), PUT /settings/ai/key (one provider key per provider, write-only), GET /settings/ai/calls (the per-use audit). Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic (the semantic index's per-source doors and chunking knobs). */
@Controller()
export class AiController {
  constructor(private readonly svc: AiService, private readonly registry81: AiRegistry81Service) {}

  /** Item 81 (decision 551): posture + citation/eval enforcement settings (flag OFF by default). */
  @Get("settings/ai/registry81")
  async registry81State() {
    return this.registry81.state();
  }

  /** Item 81: one AI run with its cited records, HITL approvals, review flags and audit rows. */
  @Get("settings/ai/runs/:id/links")
  async runLinks(@Param("id") id: string) {
    return this.registry81.runLinks(id);
  }

  /** Item 81: the open citation review queue (admin). */
  @Get("settings/ai/review-flags")
  async reviewFlags() {
    return this.registry81.reviewFlags();
  }

  @Post("settings/ai/review-flags/:id/resolve")
  @HttpCode(200)
  async reviewResolve(@Param("id") id: string, @Body() body: { resolution?: string }) {
    return this.registry81.reviewResolve(id, String(body?.resolution ?? "").slice(0, 1000));
  }

  @Post("ai/feedback")
  @HttpCode(200)
  async feedback(@Body() body: unknown) {
    return this.svc.feedback(body);
  }

}
