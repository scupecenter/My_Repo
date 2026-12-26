import { Controller, Get, Query } from '@nestjs/common';
import { WarehouseLotsService } from './warehouse-lots.service';

/** Contract 0.15.3822 (migration 3822): the warehouse lots option, the stock per lot and the first-expiry-first suggestion. */
@Controller()
export class WarehouseLotsController {
  constructor(private readonly svc: WarehouseLotsService) {}

  @Get('warehouse/stock/lots')
  levels(@Query() q: Record<string, unknown>) {
    return this.svc.levels(q);
  }

  @Get('warehouse/lots/suggest')
  suggest(@Query() q: Record<string, unknown>) {
    return this.svc.suggest(q);
  }
}
