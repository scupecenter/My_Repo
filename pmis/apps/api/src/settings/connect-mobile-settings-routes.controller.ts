import { Body, Controller, Get, Put } from '@nestjs/common';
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
}
