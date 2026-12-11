import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { StorageDriverService } from './storage-driver.service';

/**
 * Settings-completeness audit P15 gap #13 (migration 9637): the file storage driver (ADR 0008 amendment 3).
 * Read-only live status plus validated change requests for the installer. The driver itself is install-time-only:
 * switching needs the installer (environment + `mc mirror` + restart), so no endpoint here flips it at runtime and no
 * keys are ever accepted or returned. Every change has a reason, step-up and an audit row.
 */
@Controller('settings/storage-driver')
export class StorageDriverController {
  constructor(private readonly svc: StorageDriverService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Get('requests')
  requests(@Query('status') status?: string) {
    return this.svc.requests(status);
  }

  @Post('requests')
  request(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.request(auth, body);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  withdraw(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.withdraw(auth, id, body);
  }

  @Post('requests/:id/mark-applied')
  @HttpCode(200)
  async markApplied(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.markApplied(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.row_version));
    return r;
  }
}
