import { Body, Controller, Get, Headers, Put } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectAdvancedService } from '../connect-advanced/connect-advanced.service';

@Controller('settings')
export class ConnectAdvancedSettingsController {
  constructor(private readonly svc: ConnectAdvancedService) {}

  @Get('connect-advanced') state() { return this.svc.settingsState(); }
  @Put('connect-advanced') set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(auth, ifMatch, body);
  }
  @Get('connect-policies') policies() { return this.svc.policiesState(); }
  @Put('connect-policies') setPolicies(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setPolicies(auth, ifMatch, body);
  }
}
