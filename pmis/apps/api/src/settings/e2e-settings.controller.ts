import { Body, Controller, Delete, Get, Headers, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { E2eSettingsService, E2eSettingsState } from './e2e-settings.service';

/** The Connect E2E door (contract tag `settings`, 0.15.9905, migration 9631). OFF by default. */
@Controller('settings')
export class E2eSettingsController {
  constructor(private readonly svc: E2eSettingsService) {}

  @Get('connect-e2e')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r: E2eSettingsState = await this.svc.settingsGet(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Directory integrity test (999801): admin.settings, reason, step-up, audited. */
  @Post('connect-e2e/test')
  async test(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.settingsTest(auth, body);
  }

  /** Paginated directory log (999801): admin.settings only, IDs/fingerprints only. */
  @Get('connect-e2e/log')
  async log(@Auth() auth: AuthContext, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.svc.directoryLog(auth, limit, cursor);
  }

  @Put('connect-e2e')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r: E2eSettingsState = await this.svc.settingsPut(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Complete delete of the saved settings row: the off-by-default preset answers again. */
  @Delete('connect-e2e')
  async delete(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r: E2eSettingsState = await this.svc.settingsDelete(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
