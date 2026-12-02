import { Controller, Get } from '@nestjs/common';
import { FeatureFlagsService } from './feature-flags.service';

/** Settings > Data > Feature flags (contract tag `settings`): GET /settings/feature-flags, read only, System Admin or a delegate of `admin.settings` view. */
@Controller('settings')
export class FeatureFlagsController {
  constructor(private readonly svc: FeatureFlagsService) {}

  @Get('feature-flags')
  list() {
    return this.svc.list();
  }
}
