import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SecurityPagesService, SecurityPagesAccessDto, SecurityRoleAccessDto } from '../security/security-pages.service';

/** N-050 (migration 0893): GET /settings/security-pages-access for every signed-in user, GET and PUT /settings/security-role-access for the configuration screen. */
@Controller('settings')
export class SecurityPagesController {
  constructor(private readonly svc: SecurityPagesService) {}

  @Get('security-pages-access')
  async access(): Promise<SecurityPagesAccessDto> {
    return this.svc.access();
  }

  @Get('security-role-access')
  async get(@Res({ passthrough: true }) res: Response): Promise<SecurityRoleAccessDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('security-role-access')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SecurityRoleAccessDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
