import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MethodologyService } from './methodology.service';

/** Multi-methodology and Agile doors (97033): effective config, board,
 * work items, sprints, releases, roles, portfolio rollup, local
 * Human-in-the-Loop suggestions and absence coverage. */
@Controller()
export class MethodologyController {
  constructor(private readonly svc: MethodologyService) {}

  @Get('projects/:id/methodology/effective')
  async effective(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.effective(id);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('projects/:id/methodology')
  async saveProject(@Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveProject(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('projects/:id/agile/board')
  board(@Param('id') id: string) { return this.svc.board(id); }

  @Post('projects/:id/agile/work-items')
  createWorkItem(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createWorkItem(auth, id, body);
  }

  @Put('projects/:id/agile/work-items/:itemId')
  saveWorkItem(@Auth() auth: AuthContext, @Param('id') id: string, @Param('itemId') itemId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveWorkItem(auth, id, itemId, ifMatch, body);
  }

  @Post('projects/:id/agile/sprints')
  createSprint(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createSprint(auth, id, body);
  }

  @Put('projects/:id/agile/sprints/:sprintId')
  saveSprint(@Auth() auth: AuthContext, @Param('id') id: string, @Param('sprintId') sprintId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveSprint(auth, id, sprintId, ifMatch, body);
  }

  @Post('projects/:id/agile/releases')
  createRelease(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createRelease(auth, id, body);
  }

  @Put('projects/:id/agile/releases/:releaseId')
  saveRelease(@Auth() auth: AuthContext, @Param('id') id: string, @Param('releaseId') releaseId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveRelease(auth, id, releaseId, ifMatch, body);
  }

  @Post('projects/:id/methodology/roles')
  createRole(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createRole(auth, id, body);
  }

  @Delete('projects/:id/methodology/roles/:roleId')
  removeRole(@Auth() auth: AuthContext, @Param('id') id: string, @Param('roleId') roleId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.removeRole(auth, id, roleId, ifMatch, body);
  }

  @Get('methodology/portfolio-rollup')
  portfolioRollup() { return this.svc.portfolioRollup(); }

  @Post('projects/:id/methodology/ai-suggestions')
  @HttpCode(200)
  aiSuggestions(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.aiSuggestions(id, body);
  }

  @Post('projects/:id/methodology/ai-decisions')
  aiDecision(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.aiDecision(auth, id, body);
  }

  @Get('projects/:id/agile/flow-metrics')
  flowMetrics(@Param('id') id: string) { return this.svc.flowMetrics(id); }

  @Get('projects/:id/methodology/hybrid-rollup')
  hybridRollup(@Param('id') id: string) { return this.svc.hybridRollup(id); }

  @Get('projects/:id/methodology/absence-coverage')
  absenceCoverage(@Param('id') id: string) { return this.svc.absenceCoverage(id); }
}
