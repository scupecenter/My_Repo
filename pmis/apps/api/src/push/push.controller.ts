import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PushService } from './push.service';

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

  /** C5-15: the caller's My Day push switches (one per box, all off by default). */
  @Get('me/push/my-day')
  myDay(@Auth() auth: AuthContext) {
    return this.push.myDayPrefs(auth);
  }

  @Put('me/push/my-day')
  myDaySave(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.push.saveMyDayPrefs(auth, body);
  }

  @Get('admin/web-push')
  admin(@Auth() auth: AuthContext) {
    return this.push.adminStatus(auth);
  }
}
