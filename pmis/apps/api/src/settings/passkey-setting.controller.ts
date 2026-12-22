import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PasskeyService, PasskeySettingDto } from '../auth/passkeys.service';

/** Contract `settings` and `me` (0.15.194, migration 0294): the passkey setting (System Admin writes), the account holder's own passkeys, and the admin recovery. */
@Controller('settings/passkeys')
export class PasskeySettingController {
  constructor(private readonly svc: PasskeyService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<PasskeySettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PasskeySettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

