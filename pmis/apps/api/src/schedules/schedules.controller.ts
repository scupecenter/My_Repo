import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SchedulesService } from './schedules.service';

/** The job hours and run-now (contract tag `settings`, 0.15.2772). */
@Controller()
export class SchedulesController {
  constructor(private readonly svc: SchedulesService) {}

  @Get('settings/schedules')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/schedules')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('settings/schedules/run-now')
  @HttpCode(202)
  runNow(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.runNow(auth, body);
  }

  @Get('settings/schedules/late-after')
  async getLate(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getLate(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/schedules/late-after')
  async putLate(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putLate(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
