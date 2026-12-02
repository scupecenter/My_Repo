import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WarehouseCurrencyService, type WarehouseCurrencyStateDto } from './warehouse-currency.service';

/** Contract 0.15.3823 (migration 3823): the warehouse currency (default LYD), labelling the unit cost and the stock value. */
@Controller()
export class WarehouseCurrencyController {
  constructor(private readonly svc: WarehouseCurrencyService) {}

  @Get('settings/warehouse-currency')
  async get(@Res({ passthrough: true }) res: Response): Promise<WarehouseCurrencyStateDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/warehouse-currency')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WarehouseCurrencyStateDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
