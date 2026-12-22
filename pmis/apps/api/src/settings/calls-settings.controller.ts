import { Body, Controller, Get, Headers, Post, Put } from '@nestjs/common';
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

  @Post('settings/calls-config/test')
  testConfig(): Promise<Record<string, unknown>> {
    return this.calls.testConfig();
  }
}
