import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ProgramsDashboardService } from './programs-dashboard.service';

/**
 * MRG-05 programme dashboard scope (ported from #4484 onto the #4546
 * core, migration 202612312410): leadership portfolio view, per-programme
 * dashboard, platform scope descriptor, steering escalation stamped
 * scope_type='program', and project unlink through the existing detach
 * door. Registered before ProgramsController so the literal
 * 'portfolio' route wins over ':id'. Every door re-checks
 * program_can() in the database: a programme manager acts only inside
 * their programme.
 */
@Controller('programs')
export class ProgramsDashboardController {
  constructor(private readonly svc: ProgramsDashboardService) {}

  @Get('portfolio')
  portfolio(@Auth() a: AuthContext) { return this.svc.portfolioView(a); }

  @Get(':id/dashboard')
  dashboard(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.dashboard(a, id);
  }

  @Get(':id/platform-scope')
  platformScope(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.platformScope(a, id);
  }

  @Post(':id/escalations') @HttpCode(201)
  escalate(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.escalate(a, id, b);
  }

  @Post(':id/projects/:projectId/unlink') @HttpCode(200)
  unlink(@Auth() a: AuthContext, @Param('id') id: string,
    @Param('projectId') projectId: string, @Body() b: unknown) {
    return this.svc.unlink(a, id, projectId, b);
  }
}
