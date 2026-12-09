import { Controller, Get, Param, Query } from '@nestjs/common';
import { RulesCatalogueService } from './rules-catalogue.service';

/** U-12 step 1 (migration 3950): the Rules registry. Read only; System Admin or admin.settings, checked again by each database function. */
@Controller('settings/rules-catalogue')
export class RulesCatalogueController {
  constructor(private readonly svc: RulesCatalogueService) {}

  @Get()
  list(@Query() q: unknown) {
    return this.svc.list(q);
  }

  @Get('kinds')
  kinds() {
    return this.svc.kinds();
  }

  @Get(':kind/:id/fires')
  fires(@Param('kind') kind: string, @Param('id') id: string, @Query() q: unknown) {
    return this.svc.fires(kind, id, q);
  }
}
