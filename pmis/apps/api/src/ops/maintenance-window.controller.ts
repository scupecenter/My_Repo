import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MaintenanceWindowDto, MaintenanceWindowService } from './maintenance-window.service';

/** Contract `settings` (migration 0894): GET and PUT /settings/maintenance-window, the scheduled maintenance window (banner and announcement; no sign-in block). */
@Controller('settings/maintenance-window')
export class MaintenanceWindowController {
  constructor(private readonly svc: MaintenanceWindowService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<MaintenanceWindowDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<MaintenanceWindowDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
