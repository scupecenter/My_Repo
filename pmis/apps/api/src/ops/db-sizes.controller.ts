import { Controller, Get } from '@nestjs/common';
import { DbSizesDto, DbSizesService } from './db-sizes.service';

/** Contract `settings` (migration 0914): GET /settings/system-health/db-sizes, read only, System Admin only. */
@Controller('settings/system-health/db-sizes')
export class DbSizesController {
  constructor(private readonly svc: DbSizesService) {}

  @Get()
  get(): Promise<DbSizesDto> {
    return this.svc.get();
  }
}
