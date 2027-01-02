import { Body, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';

/** The service door one settings-document controller answers through. */
interface SettingsDocumentService {
  settings(auth: AuthContext): Promise<Record<string, unknown>>;
  saveSettings(
    auth: AuthContext,
    ifMatch: string | undefined,
    body: unknown,
  ): Promise<Record<string, unknown>>;
}

/**
 * The one settings-document controller: GET answers the document and
 * PUT saves it, each stamping the version as the ETag exactly as the
 * per-area controllers did inline. The subclass owns only the route
 * (@Controller('settings/<area>')) and its service.
 */
export abstract class SettingsDocumentController {
  protected abstract readonly svc: SettingsDocumentService;

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.document(res, () => this.svc.settings(auth));
  }

  @Put()
  async put(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.document(res, () => this.svc.saveSettings(auth, ifMatch, body));
  }

  private async document(
    res: Response,
    load: () => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const r = await load();
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
