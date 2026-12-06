import { Controller, Get } from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';

/**
 * FT-32 (contract 0.15.5070): the app marketplace, Administration > Settings > Screens > Marketplace. One read-only catalogue of every optional
 * part of the system (built-in modules, custom registers, interface features and module switches), each card naming the Settings screen that owns it.
 * The catalogue stores nothing: the state is read from the owning mechanisms. This slice is the read; a switch acts through its own existing route.
 */
@Controller('settings')
export class MarketplaceController {
  constructor(private readonly svc: MarketplaceService) {}

  @Get('marketplace')
  get() {
    return this.svc.get();
  }
}
