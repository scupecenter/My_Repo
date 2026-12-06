import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ViewAsDto, ViewAsService } from './view-as.service';

/**
 * Contract `settings` (migration 0905): POST /settings/view-as/start and /settings/view-as/end, the view-as doors
 * (System Admin only, step-up on start). While a view-as is in force the session is read-only and every read runs with
 * the target's rights; GET /auth/session reports the view-as.
 */
@Controller('settings/view-as')
export class ViewAsController {
  constructor(private readonly svc: ViewAsService) {}

  @Post('start')
  @HttpCode(200)
  start(@Auth() auth: AuthContext, @Body() body: unknown): Promise<ViewAsDto> {
    return this.svc.start(auth, body);
  }

  @Post('end')
  @HttpCode(200)
  end(@Auth() auth: AuthContext): Promise<ViewAsDto> {
    return this.svc.end(auth);
  }
}
