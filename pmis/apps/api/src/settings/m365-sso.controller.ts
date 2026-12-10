import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { M365SsoService } from './m365-sso.service';

/** GAP2-05 (migration 8910): GET and PUT /settings/m365-sso, the Microsoft 365 / Entra ID preset of Settings > Security > Identity. */
@Controller('settings/m365-sso')
export class M365SsoController {
  constructor(private readonly svc: M365SsoService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    res.setHeader('Cache-Control', 'no-store');
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
