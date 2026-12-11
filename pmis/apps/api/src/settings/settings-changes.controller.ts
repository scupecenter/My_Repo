import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SettingsChangesService } from './settings-changes.service';

/** C2-6: the server-side filtered 'recent changes' list of the settings home page (0.15.10361). */
@Controller('settings')
export class SettingsChangesController {
  constructor(private readonly changes: SettingsChangesService) {}

  @Get('changes')
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.changes.list(auth, q);
  }
}
