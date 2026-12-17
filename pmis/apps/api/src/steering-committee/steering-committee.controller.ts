import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SteeringCommitteeService } from "./steering-committee.service";

/** Steering committee (item 11): one unified screen over /steering-committee. */
@Controller("steering-committee")
export class SteeringCommitteeController {
  constructor(private readonly svc: SteeringCommitteeService) {}
  @Get() screen(@Auth() a: AuthContext) { return this.svc.screen(a); }
  @Put() saveCommittee(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveCommittee(a, b); }
  @Put("settings") saveSettings(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveSettings(a, b); }
  @Post("submissions") @HttpCode(201) submit(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.submit(a, b); }
  @Post("submissions/:id/review") @HttpCode(200) review(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.review(a, id, b); }
  @Post("submissions/:id/vote") @HttpCode(200) vote(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.vote(a, id, b); }
  @Post("submissions/:id/decide") @HttpCode(200) decide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.decide(a, id, b); }
  @Post("submissions/:id/evidence") @HttpCode(200) evidence(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.evidenceChange(a, id, b); }
  @Get("submissions/:id/verify") verify(@Auth() a: AuthContext, @Param("id") id: string) { return this.svc.verify(a, id); }
  @Post("actions/:id/close") @HttpCode(200) close(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.closeAction(a, id, b); }
  @Post("submissions/:id/acknowledge") @HttpCode(200) ack(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.acknowledge(a, id, b); }
  @Post("submissions/:id/escalate") @HttpCode(201) escalate(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.escalate(a, id, b); }
  @Post("submissions/:id/respond") @HttpCode(201) respond(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.respond(a, id, b); }
  @Post("submissions/:id/connect-meeting") @HttpCode(201) scheduleMeeting(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.scheduleMeeting(a, id, b); }
  @Post("submissions/:id/connect-meeting/minutes-capture") @HttpCode(200) captureMinutes(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.captureMinutes(a, id, b); }
  @Post("tick") @HttpCode(200) tick(@Auth() a: AuthContext) { return this.svc.tick(a); }
}
