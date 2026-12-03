import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { FeatureFlagsService } from './feature-flags.service';

/**
 * Settings > Data > Feature flags (contract tag `settings`): GET /settings/feature-flags (System Admin or a delegate of `admin.settings` view) and PUT /settings/feature-flags/{key}
 * (If-Match; `admin.feature_flags` edit, which no profile holds by default; only `ui.features.<section>` flags).
 */
@Controller('settings')
export class FeatureFlagsController {
  constructor(private readonly svc: FeatureFlagsService) {}

  @Get('feature-flags')
  async list(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.list();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('feature-flags/:key')
  async set(@Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.set(key, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
