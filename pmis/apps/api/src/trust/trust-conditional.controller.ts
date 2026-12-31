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

  @Post('keys/rotate') @HttpCode(200)
  rotateKey(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rotateKey(auth, body); }

  @Post('keys/revoke') @HttpCode(200)
  revokeKey(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.revokeKey(auth, body); }

  @Post('oauth/clients') @HttpCode(200)
  createClient(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createOAuthClient(auth, body); }

  @Post('oauth/clients/revoke') @HttpCode(200)
  revokeClient(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.revokeOAuthClient(auth, body); }

  @Post('oauth/test') @HttpCode(200)
  testOAuth(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.testOAuth(auth, body); }

  @Public() @Post('oauth/token') @HttpCode(200)
  token(@Body() body: unknown) { return this.svc.oauthToken(body); }

  @Post('seal/setup') @HttpCode(200)
  setupSeal(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.setupSealVault(auth, body); }

  @Post('seal/unlock') @HttpCode(200)
  unlockSeal(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.unlockSealVault(auth, body); }

  @Post('seal/lock') @HttpCode(200)
  lockSeal(@Auth() auth: AuthContext) { return this.svc.lockSealVault(auth); }

  @Post('seal/rewrap') @HttpCode(200)
  rewrapSecrets(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rewrapSecrets(auth, body); }

  @Post('secrets/wipe') @HttpCode(200)
  wipeSecret(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.wipeSecret(auth, body); }

  @Post('vc/issue') @HttpCode(200)
  issueVc(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.issueVc(auth, body); }

  @Post('vc/verify') @HttpCode(200)
  verifyVc(@Body() body: unknown) { return this.svc.verifyVc(body); }

  @Post('vc/test') @HttpCode(200)
  testVc(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.testVc(auth, body); }

  @Post('devices/revoke') @HttpCode(200)
  revokeDevice(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.revokeDevice(auth, body); }

  @Post('devices/wipe-report') @HttpCode(200)
  wipeReport(@Body() body: unknown) { return this.svc.deviceWipeReport(body); }
}
