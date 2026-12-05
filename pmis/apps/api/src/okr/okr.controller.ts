import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { OkrService } from './okr.service';

/** Goals (OKR) and the record's own page (contract tag `okr`, 0.15.5004; migrations 4245, 4228). */
@Controller()
export class OkrController {
  constructor(private readonly svc: OkrService) {}

  @Get('okr/goals') overview(@Auth() auth: AuthContext) { return this.svc.overview(auth); }
  @Get('okr/goals/:id') detail(@Auth() auth: AuthContext, @Param('id') id: string) { return this.svc.detail(auth, id); }
  @Post('okr/goals') @HttpCode(201) create(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveGoal(auth, null, body); }
  @Put('okr/goals/:id') update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.saveGoal(auth, id, body); }
  @Post('okr/goals/:id/key-results') @HttpCode(201) addKr(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.saveKeyResult(auth, id, null, body); }
  @Put('okr/goals/:id/key-results/:kid') setKr(@Auth() auth: AuthContext, @Param('id') id: string, @Param('kid') kid: string, @Body() body: unknown) { return this.svc.saveKeyResult(auth, id, kid, body); }
  @Post('okr/goals/:id/key-results/:kid/refresh') @HttpCode(200) refresh(@Auth() auth: AuthContext, @Param('id') id: string, @Param('kid') kid: string) { return this.svc.refresh(auth, id, kid); }
  @Post('okr/goals/:id/links') @HttpCode(200) link(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.link(auth, id, body); }

  @Get('registers/:key/records/:entity/page') pageGet(@Auth() auth: AuthContext, @Param('key') key: string, @Param('entity') entity: string) { return this.svc.pageGet(auth, key, entity); }
  @Put('registers/:key/records/:entity/page') pageSave(@Auth() auth: AuthContext, @Param('key') key: string, @Param('entity') entity: string, @Body() body: unknown) { return this.svc.pageSave(auth, key, entity, body); }

  @Get('settings/goals-visibility')
  async visibility(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.visibility(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/goals-visibility')
  async setVisibility(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setVisibility(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
