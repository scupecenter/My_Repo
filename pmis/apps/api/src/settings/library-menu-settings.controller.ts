import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { LibraryMenuService } from '../library/library.service';

/** W5 (contract 0.15.70, migration 0151): Library > Forms and Archive, Settings > Documents > Form templates and Archive. The database checks the rights. */
@Controller()
export class LibraryMenuSettingsController {
  constructor(
    private readonly lib: LibraryMenuService,
  ) {}

  @Get('settings/document-marks')
  marks() {
    return this.lib.marksSetting();
  }

  @Put('settings/document-marks/:code')
  setMarks(@Auth() auth: AuthContext, @Param('code') code: string, @Body() body: unknown) {
    return this.lib.setMarks(auth, code, body);
  }

  @Get('settings/library-archive')
  async setting(@Res({ passthrough: true }) res: Response) {
    const r = await this.lib.archiveSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/library-archive')
  async setSetting(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.setArchiveSetting(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
