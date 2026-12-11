import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { HighRiskActionsService } from './high-risk-actions.service';

/** C2-8: the central registry of high-risk actions that deserve the countdown confirm (contract tag `settings`). */
@Controller('settings/high-risk-actions')
export class HighRiskActionsController {
  constructor(private readonly actions: HighRiskActionsService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.actions.list(auth);
  }

  @Put()
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.actions.save(auth, body);
  }

  @Delete(':action_key')
  remove(@Auth() auth: AuthContext, @Param('action_key') actionKey: string, @Query('reason') reason: string | undefined) {
    return this.actions.remove(auth, actionKey, reason);
  }
}
