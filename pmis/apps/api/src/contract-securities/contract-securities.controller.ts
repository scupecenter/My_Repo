import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ContractSecuritiesService } from './contract-securities.service';

/**
 * FEAT-14 contract securities: tab data per contract, the check door
 * (advance gate), expiring list for extension letters, and the release
 * proposal after closure.
 */
@Controller('contracts')
export class ContractSecuritiesController {
  constructor(private readonly svc: ContractSecuritiesService) {}

  @Get('securities/expiring')
  @Header('Cache-Control', 'no-store')
  expiring(@Auth() a: AuthContext, @Query('days') days?: string) {
    return this.svc.expiring(a, days);
  }

  @Get(':id/securities')
  @Header('Cache-Control', 'no-store')
  list(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.list(a, id);
  }

  @Post('securities') @HttpCode(201)
  save(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.save(a, b);
  }

  @Post(':id/securities/check') @HttpCode(200)
  check(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.check(a, id, b);
  }

  @Get(':id/securities/release-proposal')
  @Header('Cache-Control', 'no-store')
  releasePropose(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.releasePropose(a, id);
  }
}
