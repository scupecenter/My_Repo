import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { PmoIntegrationService } from './pmo-integration.service';

/**
 * PMO-15: the connector registry, the wiring verification and the unified error states.
 * Reads need the global session guard only; a connector state change needs the guarded writer
 * (admin.settings edit, reason, audit). Nothing here gates on the PMO type.
 */
@Controller('pmo-integration')
export class PmoIntegrationController {
  constructor(private readonly svc: PmoIntegrationService) {}

  @Get('connectors')
  connectors() {
    return this.svc.connectors();
  }

  @Patch('connectors/:key')
  updateConnector(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.updateConnector(key, body);
  }

  @Get('wiring')
  wiring(@Auth() auth: AuthContext) {
    return this.svc.wiring(auth);
  }

  @Post('wiring/verify')
  @HttpCode(200)
  verify(@Auth() auth: AuthContext) {
    return this.svc.verify(auth);
  }

  @Get('wiring/checks')
  wiringChecks() {
    return this.svc.wiringChecks();
  }

  @Get('error-states')
  errorStates(@Auth() auth: AuthContext) {
    return this.svc.errorStates(auth);
  }
}
