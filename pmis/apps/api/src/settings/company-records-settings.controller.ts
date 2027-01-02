import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { CompanyRecordsService } from '../contractors/company-records.service';

/** Companies proposal K3 (migration 0745): company contacts, documents with expiry, compliance, and the document types of Settings. */
@Controller()
export class CompanyRecordsSettingsController {
  constructor(private readonly svc: CompanyRecordsService) {}

  @Get('settings/company-document-types')
  async types(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.types(auth);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('settings/company-document-types')
  async saveTypes(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveTypes(ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

}
