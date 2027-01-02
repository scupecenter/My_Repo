import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MethodologyService } from '../methodology/methodology.service';

/** Settings door for methodology and Agile (97033), confined to settings/. */
@Controller('settings/methodology')
export class MethodologySettingsController {
  constructor(private readonly svc: MethodologyService) {}

  @Get()
  async getMethodology(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  // Intentional settings-door pattern (duplication ruling, clone 5, kept):
  // every settings PUT takes If-Match + body, delegates to its own service
  // and answers with the new version as ETag. The doors stay separate so
  // each settings document keeps its own route, service and audit trail.
  @Put()
  async putMethodology(@Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
