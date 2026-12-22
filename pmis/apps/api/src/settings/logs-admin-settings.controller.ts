import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { LogsService } from '../logs/logs.service';

/** System Log, sessions, admin log screens, log settings and the activity report. */
@Controller()
export class LogsAdminSettingsController {
  constructor(private readonly logs: LogsService) {}

  @Get('settings/log-retention')
  async retention(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.retention(auth);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('settings/log-retention')
  async setRetention(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.setRetention(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Get('settings/log-legal-hold')
  async legalHold(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.legalHold(auth);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('settings/log-legal-hold')
  async setLegalHold(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.setLegalHold(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Get('settings/security-alerts')
  async alertSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.alertSettings(auth);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('settings/security-alerts')
  async setAlertSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.setAlertSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

}
