import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PushService } from './push.service';
import { parseLimit } from '../common/cursor';

/** Web Push (contract 0.15.156, tag notifications). A person manages only their own browsers; the admin status is System Admin only. */
@Controller()
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('me/push')
  mine(@Auth() auth: AuthContext, @Query('endpoint') endpoint?: string) {
    return this.push.myStatus(auth, endpoint);
  }

  @Post('me/push/subscribe')
  @HttpCode(200)
  subscribe(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.subscribe(auth, body);
  }

  @Post('me/push/unsubscribe')
  @HttpCode(200)
  unsubscribe(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.unsubscribe(auth, body);
  }

  @Get('admin/web-push')
  admin(@Auth() auth: AuthContext) {
    return this.push.adminStatus(auth);
  }

  @Get('admin/web-push/transport')
  transport() {
    return this.push.transport();
  }

  @Put('admin/web-push/transport')
  saveTransport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.saveTransport(auth, body);
  }

  @Delete('admin/web-push/transport')
  deleteTransport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.deleteVapid(auth, body);
  }

  @Post('admin/web-push/test-connection')
  @HttpCode(200)
  testConnection(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.testVapid(auth, body);
  }

  @Post('admin/web-push/generate')
  @HttpCode(200)
  generate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.generateVapid(auth, body);
  }

  @Post('admin/web-push/test')
  @HttpCode(200)
  test(@Auth() auth: AuthContext) {
    return this.push.testPush(auth);
  }

  @Get('admin/web-push/subscriptions')
  subscriptions(@Auth() auth: AuthContext, @Query('limit') limit?: string) {
    return this.push.adminSubscriptions(auth, parseLimit(limit ?? '200', 500));
  subscriptions(@Auth() auth: AuthContext, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.push.adminSubscriptions(auth, Math.min(Math.max(Number(limit) || 50, 1), 200), cursor);
  }

  @Delete('admin/web-push/subscriptions/:id')
  removeSubscription(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.push.adminDeleteSubscription(auth, id, body);
  }

  @Post('me/push/device')
  @HttpCode(200)
  registerDevice(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.registerDevice(auth, body);
  }

  @Post('me/push/device/unregister')
  @HttpCode(200)
  unregisterDevice(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.unregisterDevice(auth, body);
  }

  @Get('admin/push-providers')
  providerConfig(@Auth() auth: AuthContext) {
    return this.push.providerConfig(auth);
  }

  @Put('admin/push-providers')
  saveProvider(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.saveProvider(auth, body);
  }

  @Post('admin/push-providers/test')
  @HttpCode(200)
  testProvider(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.testProvider(auth, body);
  }

  @Delete('admin/push-providers')
  deleteProvider(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.deleteProvider(auth, body);
  }

  @Get('admin/push-providers/subscriptions')
  providerSubscriptions(@Auth() auth: AuthContext, @Query('provider') provider = 'expo',
    @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.push.providerSubscriptions(auth, provider, Number(limit) || 50, cursor);
  }

  @Get('admin/push-providers/delivery-log')
  deliveryLog(@Auth() auth: AuthContext, @Query('provider') provider = 'web',
    @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.push.deliveryLog(auth, provider, Number(limit) || 50, cursor);
  }

  @Get('admin/push-providers/catalogue')
  providerCatalogue(@Auth() auth: AuthContext) {
    return this.push.providerCatalogue(auth);
  }

  @Delete('admin/push-providers/mobile/:provider')
  @HttpCode(200)
  deleteMobileProvider(@Auth() auth: AuthContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.push.deleteMobileProvider(auth, provider, body);
  }

  @Post('admin/push-providers/sync')
  @HttpCode(200)
  syncProviders(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.syncProviders(auth, body);
  }
}
