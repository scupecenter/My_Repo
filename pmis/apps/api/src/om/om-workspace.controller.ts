import { Body, Controller, Get, Header, HttpCode, Post } from "@nestjs/common";
import { OmWorkspaceService } from "./om-workspace.service";

/**
 * O&M workspace (migration 999727, carrier 8/8): switcher/role routing and
 * the O&M dashboard inside the Dashboard engine, lifecycle transitions,
 * steering/authority escalation (bidirectional, one Outbox) and QR/mobile
 * field check-in. Off by default; the database doors decide permission.
 */
@Controller()
export class OmWorkspaceController {
  constructor(private readonly svc: OmWorkspaceService) {}

  @Get("dashboard/om-workspace")
  @Header("Cache-Control", "no-store")
  view() {
    return this.svc.view();
  }

  @Post("dashboard/om-workspace/transition")
  @HttpCode(200)
  transition(@Body() body: unknown) {
    return this.svc.transition(body);
  }

  @Post("dashboard/om-workspace/escalate")
  @HttpCode(200)
  escalate(@Body() body: unknown) {
    return this.svc.escalate(body);
  }

  @Post("dashboard/om-workspace/checkin")
  @HttpCode(200)
  checkin(@Body() body: unknown) {
    return this.svc.checkin(body);
  }
}
