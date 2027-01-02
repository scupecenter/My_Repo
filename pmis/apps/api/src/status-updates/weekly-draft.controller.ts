import { Controller, Get, Param } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { uuidSchema } from '../common/zod';
import { WeeklyDraftService } from './weekly-draft.service';

/** 0.15.825 (B5): the weekly status draft of one site. The route lives under /sites, the feature in the status-updates family. */
@Controller('sites')
export class WeeklyDraftController {
  constructor(private readonly svc: WeeklyDraftService) {}

  @Get(':siteId/weekly-status-draft')
  draft(@Auth() auth: AuthContext, @Param('siteId') siteId: string) {
    return this.svc.draft(auth, uuidSchema.parse(siteId));
  }
}
