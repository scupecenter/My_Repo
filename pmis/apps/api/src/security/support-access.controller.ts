import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { DelegationDto } from '../delegations/delegations.service';
import { SupportAccessService } from './support-access.service';

/** Contract `settings` (0.15.191, migration 0291): the support access setting and the support grants (System Admin only). */
@Controller()
export class SupportAccessController {
  constructor(private readonly svc: SupportAccessService) {}

  @Get('support-access')
  list(): Promise<{ items: DelegationDto[] }> {
    return this.svc.list();
  }

  @Post('support-access')
  @HttpCode(201)
  grant(@Auth() auth: AuthContext, @Body() body: unknown): Promise<DelegationDto> {
    return this.svc.grant(auth, body);
  }

  @Post('support-access/revoke-all')
  @HttpCode(200)
  revokeAll(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ revoked: number }> {
    return this.svc.revokeAll(auth, body);
  }

  @Post('support-access/:id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<DelegationDto> {
    return this.svc.revoke(auth, id, body);
  }
}
