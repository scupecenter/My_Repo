import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Req, Res, UploadedFile as Upload, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IdempotencyService } from '../db/idempotency.service';
import { IdempotentController } from '../platform/idempotent-controller';
import { UploadInterceptor, type UploadedFile } from '../imports/upload.interceptor';
import { CompanyOnboardingService } from './company-onboarding.service';

/** Companies proposal K4 (migration 0746): the onboarding checklist, the bulk status change and the import of the company templates. */
@Controller()
export class CompanyOnboardingController extends IdempotentController {
  constructor(private readonly svc: CompanyOnboardingService, idem: IdempotencyService) {
    super(idem);
  }

  @Get('settings/company-onboarding-items')
  async items(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.items(auth);
    return this.withEtag(res, Number(r.version), r);
  }

  @Put('settings/company-onboarding-items')
  async saveItems(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveItems(ifMatch, body);
    return this.withEtag(res, Number(r.version), r);
  }

  // the fixed paths first, so they are not read as a company id
  @Get('companies/onboarding')
  overview(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Post('companies/onboarding-bulk')
  @HttpCode(200)
  bulk(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined) {
    return this.runIdempotent(auth.user.id, 'bulkCompanyOnboarding', key, { body }, () => this.svc.bulk(body));
  }

  @Post('companies/import')
  @HttpCode(202)
  @UseInterceptors(UploadInterceptor)
  importTemplate(@Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Headers('idempotency-key') key: string | undefined, @Req() req: Request & { id?: string }) {
    return this.runImport(auth.user.id, 'importCompanyTemplate', key, file, {}, () => this.svc.importTemplate(auth, file, req.id));
  }

  @Get('companies/:id/onboarding')
  checklist(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.checklist(auth, id);
  }

  @Put('companies/:id/onboarding/:item')
  setStatus(@Param('id') id: string, @Param('item') item: string, @Body() body: unknown) {
    return this.svc.setStatus(id, item, body);
  }
}
