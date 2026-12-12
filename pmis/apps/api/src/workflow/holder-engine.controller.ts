import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { HolderEngineService, HolderEngineSettings } from './holder-engine.service';

/** Contract `workflow` (0.15.2970, migration 2970): the holder engine switch of Settings > Workflow. */
@Controller('workflow/holder-engine')
export class HolderEngineController {
  constructor(private readonly svc: HolderEngineService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<HolderEngineSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<HolderEngineSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
