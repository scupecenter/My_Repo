import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ApiTokenDto, ApiTokensService } from './api-tokens.service';

/** Contract `settings` (0.15.731, migration 0890): the API token setting (System Admin) and the personal API tokens. */
@Controller()
export class ApiTokensController {
  constructor(private readonly svc: ApiTokensService) {}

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
