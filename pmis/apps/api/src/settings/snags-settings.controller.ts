import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SnagsService } from '../qc/snags.service';

/** QC snags and the photos of their fix (tag qc; owner answers Q131 / Q132). */
@Controller()
export class SnagsSettingsController {
  constructor(private readonly snags: SnagsService) {}

  private tag(res: Response, r: Record<string, unknown>): Record<string, unknown> {
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  // Q229 / Q232 / Q195 (contract 0.12.4): the documents and QC settings
  @Get('settings/documents-qc')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.snags.settings(auth));
  }

  @Put('settings/documents-qc')
  async saveSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.snags.saveSettings(auth, ifMatch, body));
  }

}
