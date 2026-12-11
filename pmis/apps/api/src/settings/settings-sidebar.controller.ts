import { Body, Controller, Get, Headers, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SettingsSidebarService } from './settings-sidebar.service';

/** C2-9: the settings sidebar state in users.ui_prefs (contract tag `settings`). */
@Controller('settings')
export class SettingsSidebarController {
  constructor(private readonly sidebar: SettingsSidebarService) {}

  @Get('ui-prefs')
  get(@Auth() auth: AuthContext) {
    return this.sidebar.get(auth);
  }

  @Put('ui-prefs')
  put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.sidebar.put(auth, ifMatch, body);
  }
}
