import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IdempotencyService } from '../db/idempotency.service';
import { IdempotentController } from '../platform/idempotent-controller';
import { CompanyOnboardingService } from '../contractors/company-onboarding.service';

/** Companies proposal K4 (migration 0746): the onboarding checklist, the bulk status change and the import of the company templates. */
@Controller()
export class CompanyOnboardingSettingsController extends IdempotentController {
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

}
