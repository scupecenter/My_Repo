import { Controller, Get } from '@nestjs/common';
import { EnvSettingsService } from './env-settings.service';

/** The environment settings list (contract tag `settings`, 0.15.3271, Settings deep review item 13). Read only, System Admin. */
@Controller('settings')
export class EnvSettingsController {
  constructor(private readonly svc: EnvSettingsService) {}

  @Get('env')
  get() {
    return this.svc.list();
  }
}
