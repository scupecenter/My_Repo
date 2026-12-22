import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { E2eEncryptionService, E2eSettingsState } from './e2e-encryption.service';

/** The Connect E2E door (contract tag `settings`, 0.15.9905, migration 9631). OFF by default. */
@Controller('settings')
export class E2eSettingsController {
  constructor(private readonly svc: E2eEncryptionService) {}

  @Get('connect-e2e')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r: E2eSettingsState = await this.svc.settingsGet(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('connect-e2e')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r: E2eSettingsState = await this.svc.settingsPut(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
