import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ArchitectureOpsService } from './architecture-ops.service';

/** ARC 1E (migrations 999642-999648): system health, SIEM export and
 * personal-data requests. System Admin only; writes need step-up. */
@Controller()
export class ArchitectureOpsController {
  constructor(private readonly svc: ArchitectureOpsService) {}

  @Get('settings/system-health/processes')
  systemHealth(): Promise<Record<string, unknown>> { return this.svc.systemHealth(); }

  @Get('settings/system-health/replication')
  async replication(): Promise<Record<string, unknown>> {
    const h = await this.svc.systemHealth();
    return { replication: h.replication, standby: h.standby };
  }

  @Post('settings/system-health/governance-dispatch')
  @HttpCode(200)
  governanceDispatch(@Auth() auth: AuthContext): Promise<Record<string, unknown>> {
    return this.svc.dispatchGovernance(auth);
  }

  @Post('settings/system-health/partition-maintain')
  @HttpCode(200)
  partitionMaintain(@Auth() auth: AuthContext): Promise<Record<string, unknown>> {
    return this.svc.partitionMaintain(auth);
  }

  @Get('settings/system-health/pr-carriers')
  prCarriers(): Promise<Record<string, unknown>> { return this.svc.prCarrierDashboard(); }

  @Post('settings/system-health/pr-carriers/plan')
  @HttpCode(200)
  prCarrierPlan(@Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.prCarrierPlan(body);
  }

  @Get('settings/siem-export')
  siemState(): Promise<Record<string, unknown>> { return this.svc.siemState(); }

  @Put('settings/siem-export')
  saveSiem(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.saveSiem(auth, body);
  }

  @Post('settings/siem-export/test')
  @HttpCode(200)
  siemTest(@Auth() auth: AuthContext): Promise<Record<string, unknown>> { return this.svc.siemTest(auth); }

  @Get('settings/release-signing')
  releaseSigning(): Promise<Record<string, unknown>> { return this.svc.releaseSigningState(); }

  @Put('settings/release-signing')
  saveReleaseSigning(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.saveReleaseSigning(auth, body);
  }

  @Get('settings/privacy/requests')
  dsrList(): Promise<Record<string, unknown>> { return this.svc.dsrList(); }

  @Post('settings/privacy/requests')
  @HttpCode(201)
  dsrCreate(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.dsrCreate(auth, body);
  }

  @Post('settings/privacy/requests/:id/transition')
  @HttpCode(200)
  dsrTransition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.dsrTransition(auth, id, body);
  }
}
