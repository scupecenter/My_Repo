import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectMobileService } from '../connect-mobile/connect-mobile.service';

/**
 * Connect Mobile device and sync doors (9732): a person registers only their own devices, sends only their own
 * queued offline actions, and the provider keys are admin-entered and write-only.
 */
@Controller()
export class ConnectMobileSettingsRoutesController {
  constructor(private readonly mobile: ConnectMobileService) {}

  @Get('settings/connect-mobile-push-keys')
  pushKeys() {
    return this.mobile.pushKeysState();
  }

  @Put('settings/connect-mobile-push-keys')
  setPushKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.setPushKey(auth, body);
  }

  @Put('settings/connect-mobile-google-services')
  setGoogleServices(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.setGoogleServices(auth, body);
  }

  @Put('settings/connect-mobile-ios-signing')
  setIosSigning(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.setIosSigning(auth, body);
  }

  @Post('settings/connect-mobile-test')
  @HttpCode(200)
  testMobile(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.testMobile(auth, body);
  }

  @Post('settings/connect-mobile-test-send')
  @HttpCode(200)
  testSendPush(@Auth() auth: AuthContext) {
    return this.mobile.testSendPush(auth);
  }

  @Get('settings/connect-mobile-build')
  buildConfig() {
    return this.mobile.buildConfigState();
  }

  @Put('settings/connect-mobile-build')
  setBuildConfig(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.setBuildConfig(auth, body);
  }

  @Post('settings/connect-mobile-build/dispatch')
  @HttpCode(200)
  dispatchBuild(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.dispatchBuild(auth, body);
  }
}
