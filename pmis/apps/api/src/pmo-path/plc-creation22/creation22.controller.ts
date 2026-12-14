import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../../auth/decorators';
import type { AuthContext } from '../../auth/auth.types';
import { PlcCreation22Service } from './creation22.service';

/** Persisted PLC creation22 surface (PLC-041..PLC-062): settings, records, operations and trigger tick. */
@Controller()
export class PlcCreation22Controller {
  constructor(private readonly svc: PlcCreation22Service) {}

  @Get('pmo/plc-creation/surface')
  async surface(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.surface(auth, project); }

  @Get('pmo/plc-creation/settings')
  async settings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.getSettings(auth, project); }

  @Put('pmo/plc-creation/settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('pmo/plc-creation/settings/rollback')
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rollbackSettings(auth, body); }

  @Get('pmo/plc-creation/settings/export')
  async exportSettings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.exportSettings(auth, project); }

  @Get('pmo/plc-creation/records')
  async records(@Auth() auth: AuthContext, @Query('item') item: string, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.listRecords(auth, item, kind, status);
  }

  @Post('pmo/plc-creation/records')
  async createRecord(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createRecord(auth, body); }

  @Post('pmo/plc-creation/records/:id/transition')
  @HttpCode(200)
  async transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('pmo/plc-creation/tick')
  @HttpCode(200)
  async tick(@Auth() auth: AuthContext) { return this.svc.tick(auth); }

  @Post('pmo/plc-creation/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.run(auth, body); }
  @Get('pmo/plc-creation/initiation/users')
  async initiationUsers(@Auth() auth: AuthContext, @Query('q') q?: string) { return this.svc.initiationUsers(auth, q); }

  @Get('pmo/plc-creation/initiation/dashboard')
  async initiationDashboard(@Auth() auth: AuthContext) { return this.svc.initiationDashboard(auth); }

  @Get('pmo/plc-creation/initiation/packages')
  async initiationList(@Auth() auth: AuthContext, @Query('status') status?: string) { return this.svc.initiationList(auth, status); }

  @Post('pmo/plc-creation/initiation/packages')
  async initiationSave(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.initiationSave(auth, body); }

  @Get('pmo/plc-creation/initiation/packages/:id')
  async initiationGet(@Auth() auth: AuthContext, @Param('id') id: string) { return this.svc.initiationGet(auth, id); }

  @Post('pmo/plc-creation/initiation/packages/:id/submit')
  @HttpCode(200)
  async initiationSubmit(@Auth() auth: AuthContext, @Param('id') id: string) { return this.svc.initiationSubmit(auth, id); }

  @Post('pmo/plc-creation/initiation/packages/:id/decide')
  @HttpCode(200)
  async initiationDecide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationDecide(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/activate')
  @HttpCode(200)
  async initiationActivate(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationActivate(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/steering-vote')
  @HttpCode(200)
  async steeringVote(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.steeringVote(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/steering-meetings')
  async steeringMeetingSave(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.steeringMeetingSave(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/exception-escalate')
  @HttpCode(200)
  async initiationExceptionEscalate(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationExceptionEscalate(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/steering-decide')
  @HttpCode(200)
  async initiationSteeringDecide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationSteeringDecide(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/ai-drafts')
  async initiationAiDraftSave(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationAiDraftSave(auth, id, body); }

  @Post('pmo/plc-creation/initiation/ai-drafts/:id/apply')
  @HttpCode(200)
  async initiationAiDraftApply(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationAiDraftApply(auth, id, body); }

  @Post('pmo/plc-creation/initiation/packages/:id/dissolve')
  @HttpCode(200)
  async initiationDissolve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.initiationDissolve(auth, id, body); }

  @Post('pmo/plc-creation/relations/link')
  @HttpCode(200)
  async projectRelationLink(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.projectRelationLink(auth, body); }

  @Post('pmo/plc-creation/gate-decisions')
  @HttpCode(200)
  async gateDecisionRecord(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.gateDecisionRecord(auth, body); }

  @Post('pmo/plc-creation/gate-decisions/:id/redeliver')
  @HttpCode(200)
  async gateEventRedeliver(@Auth() auth: AuthContext, @Param('id') id: string) { return this.svc.gateEventRedeliver(auth, id); }

  @Post('pmo/plc-creation/initiation/tick')
  @HttpCode(200)
  async initiationTick(@Auth() auth: AuthContext) { return this.svc.initiationTick(auth); }
}
