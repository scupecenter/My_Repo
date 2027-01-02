import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { StepUpService } from '../auth/step-up.service';
import { etagHeader } from '../common/etag';
import { DocumentEngineService } from '../document-lifecycle/document-engine.service';

/**
 * Settings > Data > Document engine (item 05, migration 12703): the complete
 * switches of the Unified Document & Template Engine. Read by every signed-in
 * user (the engine enforces them in-request); changed by a System Admin with
 * reason, step-up and If-Match, audited in the database door.
 */
@Controller('settings')
export class DocumentEngineSettingsController {
  constructor(private readonly engine: DocumentEngineService, private readonly stepUp: StepUpService) {}

  @Get('document-engine')
  async get(@Res({ passthrough: true }) res: Response) {
    const s = await this.engine.settings();
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }

  @Put('document-engine')
  async put(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    await this.stepUp.require(auth);
    const s = await this.engine.saveSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }
}
