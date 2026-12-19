import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DelegationDto, DelegationsService } from './delegations.service';

@Controller('delegations')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.delegations.list(auth, query);
  }

  @Get('policy')
  policy() {
    return this.delegations.policy();
  }

  @Put('policy')
  savePolicy(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.delegations.savePolicy(auth, ifMatch, body);
  }

  @Post('policy/test')
  @HttpCode(200)
  testPolicy(@Body() body: unknown) {
    return this.delegations.testPolicy(body);
  }

  @Post('policy/reset')
  @HttpCode(200)
  resetPolicy(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.delegations.resetPolicy(auth, ifMatch, body);
  }

  @Post()
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<DelegationDto> {
    return this.delegations.create(auth, body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<DelegationDto> {
    return this.delegations.revoke(auth, id, body);
  }
}
