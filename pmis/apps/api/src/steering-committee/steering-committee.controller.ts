import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SteeringCommitteeService } from "./steering-committee.service";

/** Steering committee (item 11): one unified screen over /steering-committee. */
@Controller("steering-committee")
export class SteeringCommitteeController {
  constructor(private readonly svc: SteeringCommitteeService) {}
  @Get() screen(@Auth() a: AuthContext, @Query("submission") submission?: string) { return this.svc.screen(a, submission); }
  @Put() saveCommittee(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveCommittee(a, b); }
  @Put("settings") saveSettings(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveSettings(a, b); }
  @Post("submissions") @HttpCode(201) submit(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.submit(a, b); }
  @Post("submissions/:id/review") @HttpCode(200) review(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.review(a, id, b); }
  @Post("submissions/:id/vote") @HttpCode(200) vote(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.vote(a, id, b); }
  @Post("submissions/:id/decide") @HttpCode(200) decide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.decide(a, id, b); }
  @Post("submissions/:id/evidence") @HttpCode(200) evidence(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.evidenceChange(a, id, b); }
  @Get("submissions/:id/verify") verify(@Auth() a: AuthContext, @Param("id") id: string) { return this.svc.verify(a, id); }
  @Get("submissions/:id/export") exportEvents(@Auth() a: AuthContext, @Param("id") id: string) { return this.svc.exportEvents(a, id); }
  @Post("actions/:id/close") @HttpCode(200) close(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.closeAction(a, id, b); }
  @Post("submissions/:id/acknowledge") @HttpCode(200) ack(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.acknowledge(a, id, b); }
  @Post("submissions/:id/escalate") @HttpCode(201) escalate(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.escalate(a, id, b); }
  @Post("submissions/:id/respond") @HttpCode(201) respond(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.respond(a, id, b); }
  @Post("submissions/:id/meeting") @HttpCode(200) meeting(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.meeting(a, id, b); }
  @Post("submissions/:id/connect-meeting") @HttpCode(201) scheduleMeeting(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.scheduleMeeting(a, id, b); }
  @Post("submissions/:id/connect-meeting/minutes-capture") @HttpCode(200) captureMinutes(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.captureMinutes(a, id, b); }
  @Post("submissions/:id/effects/retry") @HttpCode(200) retryEffects(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.retryEffects(a, id, b); }
  @Get("proposal-mirror") proposalMirrorStatus(@Auth() a: AuthContext) { return this.svc.proposalMirrorStatus(a); }
  @Post("proposal-mirror/backfill") @HttpCode(200) proposalMirrorBackfill(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.proposalMirrorBackfill(a, b); }
  @Post("tick") @HttpCode(200) tick(@Auth() a: AuthContext) { return this.svc.tick(a); }
  @Post("activation-test") @HttpCode(200) activationTest(@Auth() a: AuthContext) { return this.svc.activationTest(a); }
  @Post("activation-wipe") @HttpCode(200) activationWipe(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.activationWipe(a, b); }
  @Get("unification") unificationStatus(@Auth() a: AuthContext) { return this.svc.unificationStatus(a); }
  @Put("unification/settings") unificationSettings(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.unificationSettings(a, b); }
  @Post("unification/backfill") @HttpCode(200) unificationBackfill(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.unificationBackfill(a, b); }
  @Post("unification/proposals") @HttpCode(201) routeProposal(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.routeProposal(a, b); }
  @Post("unification/decisions") @HttpCode(201) routeDecision(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.routeDecision(a, b); }
  @Post("om-proposals") @HttpCode(201) omProposal(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.omProposal(a, b); }
  @Post("committee-clear") @HttpCode(200) committeeClear(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.committeeClear(a, b); }
}
