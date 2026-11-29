import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ApiTokenDto, ApiTokenSettingDto, ApiTokensService } from './api-tokens.service';

/** Contract `settings` (0.15.731, migration 0890): the API token setting (System Admin) and the personal API tokens. */
@Controller()
export class ApiTokensController {
  constructor(private readonly svc: ApiTokensService) {}

  @Get('settings/api-tokens')
  async getSetting(@Res({ passthrough: true }) res: Response): Promise<ApiTokenSettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/api-tokens')
  async setSetting(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ApiTokenSettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** The caller's own tokens. `?all=1` is for a System Admin (everyone's). */
  @Get('me/api-tokens')
  list(@Query('all') all?: string): Promise<{ enabled: boolean; max_days: number; scopes: string[]; items: ApiTokenDto[] }> {
    return this.svc.list(all === '1');
  }

  @Post('me/api-tokens')
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ token: ApiTokenDto; secret: string }> {
    return this.svc.create(auth, body);
  }

  @Post('me/api-tokens/:id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<ApiTokenDto> {
    return this.svc.revoke(auth, id, body);
  }
}
