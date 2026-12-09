import { Body, Controller, Get, Headers, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { OmTeamAssignedService } from './om-team-assigned.service';

/** The O&M team switch `views.om_team_assigned` (contract 0.15.9613, migration 9613, dismantle plan 2c). */
@Controller('settings')
export class OmTeamAssignedController {
  constructor(private readonly svc: OmTeamAssignedService) {}

  @Get('om-team-assigned')
  get() {
    return this.svc.get();
  }

  @Put('om-team-assigned')
  put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.put(auth, ifMatch, body);
  }
}
