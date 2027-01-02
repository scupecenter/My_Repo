import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ImportsSettingsService } from './imports-settings.service';
import { StepUpService } from '../auth/step-up.service';

/** Settings, Imports: the background threshold of batches (contract tag `settings`, 0.14.6, migration 0075). */
@Controller('settings')
export class ImportsSettingsController {
  constructor(private readonly svc: ImportsSettingsService, private readonly stepUp: StepUpService) {}

  @Get('imports')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** D49 part 3 (migration 0492): the upload policy of the imports, enforce or accept_incomplete. */
  @Get('imports/upload-policy')
  async getPolicy(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPolicy();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports/upload-policy')
  async putPolicy(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putPolicy(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** DI-2 (migration 0931): the score thresholds of the data intake match engine. */
  @Get('imports/match')
  async getMatch(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getMatch();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports/match')
  async putMatch(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putMatch(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Excel security (10910): signed identity, allowlist/limits, worker, scan, rate, retention, audit. */
  @Get('imports/excel-security')
  async getExcelSecurity(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getExcelSecurity();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports/excel-security')
  async putExcelSecurity(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    await this.stepUp.require(auth); // ARC-17: excel security is a destructive-settings write
    const r = await this.svc.putExcelSecurity(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('imports/match/test')
  @HttpCode(200)
  testMatch(@Body() body: unknown) {
    return this.svc.testMatch(body);
  }

  /** DI-5 (migration 0935): who may merge duplicate sites. */
  @Get('imports/merge')
  async getMerge(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getMerge();
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Put('imports/merge')
  async putMerge(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putMerge(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  /** DI-7 (migration 10032): the file inbox rules and limits. */
  @Get('imports/inbox')
  async getInbox(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getInbox();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports/inbox')
  async putInbox(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putInbox(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
