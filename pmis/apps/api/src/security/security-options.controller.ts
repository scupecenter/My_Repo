import { Body, Controller, Get, Headers, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SecurityOptionsDto, SecurityOptionsService } from './security-options.service';

/** Contract `settings` (0.15.1121 + item 1, migrations 1121+12246): GET and PUT /settings/security-options (scan on by default, full admin settings, scan counts) and POST /settings/security-options/rescan (scan now). */
@Controller('settings/security-options')
export class SecurityOptionsController {
  constructor(private readonly svc: SecurityOptionsService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<SecurityOptionsDto> {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('rescan')
  async rescan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.rescanNow(auth, body);
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SecurityOptionsDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
