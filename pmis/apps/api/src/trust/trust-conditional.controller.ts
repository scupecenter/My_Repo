import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { TrustConditionalService } from './trust-conditional.service';

/** Conditional trust slices (items 4,6,7,20,21): status, key registry, OAuth clients, device revocation. */
@Controller('trust')
export class TrustConditionalController {
  constructor(private readonly svc: TrustConditionalService) {}

  @Get('status') status() { return this.svc.status(); }

  @Post('settings') @HttpCode(200)
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('key-provider/test') @HttpCode(200)
  testKeyProvider(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.testKeyProvider(auth, body); }

  @Post('keys') @HttpCode(200)
  registerKey(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.registerKey(auth, body); }

  @Post('keys/revoke') @HttpCode(200)
  revokeKey(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.revokeKey(auth, body); }

  @Post('oauth/clients') @HttpCode(200)
  createClient(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createOAuthClient(auth, body); }

  @Public() @Post('oauth/token') @HttpCode(200)
  token(@Body() body: unknown) { return this.svc.oauthToken(body); }

  @Post('devices/revoke') @HttpCode(200)
  revokeDevice(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.revokeDevice(auth, body); }

  @Post('devices/wipe-report') @HttpCode(200)
  wipeReport(@Body() body: unknown) { return this.svc.deviceWipeReport(body); }
}
