import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { MobileOfflineService } from './mobile-offline.service';

/**
 * Item 85 (migration 999655): offline-first mobile doors. A person replays only
 * their own queued ops, delta-syncs only what their regions allow, resolves
 * only their own conflict reviews, and acknowledges only their own device
 * wipe; remote revoke of another person's device needs the settings admin
 * gate inside the database door. Everything is OFF by default
 * (mobile.offline_sync.enabled) except the read-only status.
 */
@Controller('connect-mobile/offline')
export class MobileOfflineController {
  constructor(private readonly offline: MobileOfflineService) {}

  @Get('status')
  status(@Query('device_id') deviceId?: string) {
    return this.offline.status(deviceId);
  }

  @Post('replay')
  @HttpCode(200)
  replay(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.offline.replay(auth, body);
  }

  @Get('delta')
  delta(@Query('device_id') deviceId?: string, @Query('cursor') cursor?: string) {
    return this.offline.delta(deviceId, cursor);
  }

  @Get('reviews')
  reviews() {
    return this.offline.reviews();
  }

  @Post('reviews/:id/resolve')
  @HttpCode(200)
  resolveReview(@Param('id') id: string, @Body() body: unknown) {
    return this.offline.resolveReview(id, body);
  }

  @Post('devices/revoke')
  @HttpCode(200)
  remoteRevoke(@Body() body: unknown) {
    return this.offline.remoteRevoke(body);
  }

  @Post('devices/:deviceId/wipe-ack')
  @HttpCode(200)
  wipeAck(@Param('deviceId') deviceId: string) {
    return this.offline.wipeAck(deviceId);
  }
}
