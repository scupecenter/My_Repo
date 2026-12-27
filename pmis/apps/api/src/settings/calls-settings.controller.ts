import { Body, Controller, Delete, Get, Headers, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { CallsService } from '../calls/calls.service';

// Calls settings (8064): the calls.features module switch (any Connect admin) and the call server
// configuration (admin.settings only; the secret is write-only and is never returned).
@Controller()
export class CallsSettingsController {
  constructor(private readonly calls: CallsService) {}

  @Get('settings/calls-features')
  state(): Promise<Record<string, unknown>> {
    return this.calls.featuresState();
  }

  @Put('settings/calls-features')
  update(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.calls.setFeatures(auth, ifMatch, body);
  }

  @Get('settings/calls-config')
  configState(): Promise<Record<string, unknown>> {
    return this.calls.configState();
  }

  @Put('settings/calls-config')
  updateConfig(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.calls.setConfig(auth, ifMatch, body);
  }

  /** Call-invitation delivery log (99956): pending/sent/retrying/dead-letter rows, IDs-only payloads. */
  @Get('settings/calls-deliveries')
  deliveryLog(@Query('limit') limit?: string, @Query('cursor') cursor?: string): Promise<Record<string, unknown>> {
    return this.calls.deliveryLog(limit, cursor);
  }

  /** Live test against the configured LiveKit server (99953); records connector health, audited. */
  @Post('settings/calls-config/test')
  testConfig(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.calls.testConfig(auth, body);
  }

  /** Complete delete (999569): config, both sealed secrets and the test proof are wiped, calls turn off. */
  @Delete('settings/calls-config')
  clearConfig(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.calls.clearConfig(auth, ifMatch, body);
  }
}
