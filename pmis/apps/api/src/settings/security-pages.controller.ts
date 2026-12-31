import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SecurityPagesService, SecurityPagesAccessDto, SecurityRoleAccessDto } from '../security/security-pages.service';

/** N-050 (migration 0893): GET /settings/security-pages-access for every signed-in user, GET and PUT /settings/security-role-access for the configuration screen. */
@Controller('settings')
export class SecurityPagesController {
  constructor(private readonly svc: SecurityPagesService) {}

  // FEAT-23 information security
  @Get('isms/dashboard')
  async ismsDashboard() { return this.svc.ismsDashboard(); }
  @Post('isms/information-assets') @HttpCode(200)
  async ismsAsset(@Body() body: unknown) {
    return this.svc.ismsSave('information-assets', body);
  }
  @Post('isms/vulnerabilities/import') @HttpCode(200)
  async ismsImport(@Body() body: unknown) { return this.svc.ismsImport(body); }
  @Post('isms/vulnerabilities/:id/verify') @HttpCode(200)
  async ismsVerify(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.ismsVerify(id, body);
  }
  @Post('isms/controls') @HttpCode(200)
  async ismsControl(@Body() body: unknown) {
    return this.svc.ismsSave('controls', body);
  }
  @Post('isms/controls/refresh-evidence') @HttpCode(200)
  async ismsRefresh(@Body() body: unknown) {
    return this.svc.ismsRefreshEvidence(body);
  }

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
