import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoSettingsDigestService } from './pmo-settings-digest.service';

/**
 * C2-6: the weekly summary of PMO settings changes for the portfolio board (contract tag
 * `settings`, 0.15.10361, migration 10361). Generated on demand from the audit log; the manual
 * send goes through the unified notifications module (in-app/email by the channel setting), and
 * empty weeks are skipped. No new scheduler is switched on here. The digest's own settings live
 * in the `pmo.settings_digest` row (off by default).
 */
@Controller('pmo/settings-digest')
export class PmoSettingsDigestController {
  constructor(private readonly digest: PmoSettingsDigestService) {}

  @Get()
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.digest.getDigest(auth, q);
  }

  @Post('deliveries')
  @HttpCode(200)
  send(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.digest.send(auth, body);
  }

  @Get('settings')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.digest.getSettings(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.digest.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('unsubscriptions')
  @HttpCode(200)
  unsubscribe(@Auth() auth: AuthContext) {
    return this.digest.unsubscribe(auth);
  }
}
