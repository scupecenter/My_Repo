import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SecurityOptionsDto, SecurityOptionsService } from './security-options.service';

/** Contract `settings` (0.15.1370, migration 1370): GET and PUT /settings/security-options, the upload scan and page policy options. */
@Controller('settings/security-options')
export class SecurityOptionsController {
  constructor(private readonly svc: SecurityOptionsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<SecurityOptionsDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SecurityOptionsDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
