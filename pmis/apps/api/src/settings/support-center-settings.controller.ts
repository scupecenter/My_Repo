import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SupportCenterService } from '../support-center/support-center.service';

/** Support Center settings + break-glass (999684), inside Administration/Settings. */
@Controller()
export class SupportCenterSettingsController {
  constructor(private readonly svc: SupportCenterService) {}

  @Get('settings/support-center')
  state() { return this.svc.state(); }

  @Put('settings/support-center/settings')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSettings(auth, body);
  }

  @Post('settings/support-center/webhook-secret')
  @HttpCode(200)
  setWebhookSecret(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setWebhookSecret(auth, body);
  }

  @Get('settings/support-center/break-glass')
  breakGlassState() { return this.svc.breakGlassState(); }

  @Post('settings/support-center/break-glass/sessions')
  @HttpCode(201)
  breakGlassActivate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.breakGlassActivate(auth, body);
  }

  @Delete('settings/support-center/break-glass/sessions/:id')
  @HttpCode(200)
  breakGlassRevoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.breakGlassRevoke(auth, id, body);
  }
}
