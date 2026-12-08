import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WarehouseLotsService, type WarehouseLotsStateDto } from './warehouse-lots.service';

/** Contract 0.15.1510 (migration 1510): the warehouse lots option, the stock per lot and the first-expiry-first suggestion. */
/** Contract 0.15.3822 (migration 3822): the warehouse lots option, the stock per lot and the first-expiry-first suggestion. */
@Controller()
export class WarehouseLotsController {
  constructor(private readonly svc: WarehouseLotsService) {}

  @Get('settings/warehouse-lots')
  async get(@Res({ passthrough: true }) res: Response): Promise<WarehouseLotsStateDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/warehouse-lots')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WarehouseLotsStateDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('warehouse/stock/lots')
  levels(@Query() q: Record<string, unknown>) {
    return this.svc.levels(q);
  }

  @Get('warehouse/lots/suggest')
  suggest(@Query() q: Record<string, unknown>) {
    return this.svc.suggest(q);
  }
}
