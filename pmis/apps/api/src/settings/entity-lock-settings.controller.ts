import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { EntityLockSettingsService } from './entity-lock-settings.service';

/** Locks of sites and documents, off by default (contract tag `settings`, 0.15.1462, migration 1462). */
@Controller('settings/entity-locks')
export class EntityLockSettingsController {
  constructor(private readonly svc: EntityLockSettingsService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Put(':kind')
  async put(@Param('kind') kind: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(kind, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
