import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MaskedFieldsService, MaskedFieldsSettingDto } from '../auth/masked-fields.service';

/** The masking list (migration 1843), System Admin only (the database door checks). */
@Controller()
export class MaskedFieldsController {
  constructor(private readonly svc: MaskedFieldsService) {}

  @Get('settings/masked-fields')
  async get(@Res({ passthrough: true }) res: Response): Promise<MaskedFieldsSettingDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/masked-fields')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<MaskedFieldsSettingDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
