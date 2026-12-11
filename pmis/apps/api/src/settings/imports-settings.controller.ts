import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ImportsSettingsService } from './imports-settings.service';

/** Settings, Imports: the background threshold of batches (contract tag `settings`, 0.14.6, migration 0075). */
@Controller('settings')
export class ImportsSettingsController {
  constructor(private readonly svc: ImportsSettingsService) {}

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

  /** DI-10 (migration 10212): the cap on names pasted at once in the data intake review queue. */
  @Get('imports/paste-names-max')
  async getPasteNamesMax(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPasteNamesMax();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('imports/paste-names-max')
  async putPasteNamesMax(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putPasteNamesMax(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
