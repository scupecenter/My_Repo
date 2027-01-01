import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
import { AiVisualService } from "./ai-visual.service";

/** Contract 0.15.12234 (migration 12234, ISDP-09): AI visual inspection drafts for human review. */
@Controller()
export class AiVisualController {
  constructor(private readonly svc: AiVisualService) {}

  @Post("ai/visual-inspection")
  @HttpCode(200)
  async create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Get("ai/visual-inspection")
  async list(@Query("status") status: string | undefined) {
    return this.svc.list(status);
  }

  @Get("ai/visual-inspection/stats")
  async stats() {
    return this.svc.stats();
  }

  @Get("ai/visual-inspection/:id")
  async get(@Param("id") id: string) {
    return this.svc.get(id);
  }

  @ExternalCall()
  @Post("ai/visual-inspection/:id/run")
  @HttpCode(200)
  async run(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.run(id, body);
  }

  @Post("ai/visual-inspection/:id/decision")
  @HttpCode(200)
  async decide(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.decide(id, body);
  }
}
