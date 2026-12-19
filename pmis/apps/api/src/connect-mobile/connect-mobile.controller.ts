import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectMobileService } from './connect-mobile.service';

/**
 * Connect Mobile device and sync doors (9732): a person registers only their own devices, sends only their own
 * queued offline actions, and the provider keys are admin-entered and write-only.
 */
@Controller()
export class ConnectMobileController {
  constructor(private readonly mobile: ConnectMobileService) {}

  @Post('connect-mobile/push/register')
  @HttpCode(200)
  register(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.registerDevice(auth, body);
  }

  @Post('connect-mobile/push/unregister')
  @HttpCode(200)
  unregister(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.unregisterDevice(auth, body);
  }

  @Get('connect-mobile/devices')
  devices() {
    return this.mobile.myDevices();
  }

  @Post('connect-mobile/sync/actions')
  @HttpCode(200)
  sync(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.syncActions(auth, body);
  }

  @Get('connect-mobile/app-releases')
  appReleases() {
    return this.mobile.appReleases();
  }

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
}
