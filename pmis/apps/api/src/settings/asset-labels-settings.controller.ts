import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { AssetLabelsSettingsService } from './asset-labels-settings.service';

/** Settings > Warehouse: the Asset QR labels module switch (contract tag `settings`, 0.15.2450, migration 2450). */
@Controller('settings')
export class AssetLabelsSettingsController {
  constructor(private readonly svc: AssetLabelsSettingsService) {}

  @Get('asset-labels-module')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('asset-labels-module')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
