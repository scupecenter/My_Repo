import { Controller, Get } from '@nestjs/common';
import { SettingsDefaultsService } from './settings-defaults.service';

/** The shipped defaults (contract 0.15.10181, migration 10181). Read-only; the session guard is global, the database checks the rights. */
@Controller('settings')
export class SettingsDefaultsController {
  constructor(private readonly defaults: SettingsDefaultsService) {}

  @Get('defaults')
  getDefaults() {
    return this.defaults.defaults();
  }
}
