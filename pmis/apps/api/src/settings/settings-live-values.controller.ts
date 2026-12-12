import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SettingsLiveValuesService } from './settings-live-values.service';

/** C2-7: live values on the settings group cards, and "where used" for each setting (contract tag `settings`). */
@Controller('settings')
export class SettingsLiveValuesController {
  constructor(private readonly values: SettingsLiveValuesService) {}

  @Get('group-values')
  groupValues(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.values.groupValues(auth, query);
  }

  @Get(':key/where-used')
  whereUsed(@Auth() auth: AuthContext, @Param('key') key: string, @Query() query: Record<string, unknown>) {
    return this.values.whereUsed(auth, key, query);
  }
}
