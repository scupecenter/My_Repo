import { Body, Controller, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SelfHealingService } from '../integrations/self-healing/self-healing.service';

/**
 * Unified bounce/suppression (03) and connector self-healing (AUTO-01),
 * migration 12702: Settings > Integrations. admin.integrations (or
 * admin.settings) view/edit, a reason on every change, audited in the
 * database doors; the feedback secret is sealed and write-only.
 */
@Controller('settings/integrations/self-healing')
export class SelfHealingController {
  constructor(private readonly svc: SelfHealingService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Put('settings')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSettings(auth, body);
  }

  @Post('suppressions')
  @HttpCode(200)
  suppress(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.suppress(auth, body);
  }

  @Post('suppressions/:id/release')
  @HttpCode(200)
  release(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.release(auth, id, body);
  }

  @Post('dlq/replay')
  @HttpCode(200)
  replayDlq(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.replayDlq(auth, body);
  }

  @Post('circuit-resets')
  @HttpCode(200)
  resetCircuit(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.resetCircuit(auth, body);
  }

  @Post('runs')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.runNow(auth, body);
  }
}
