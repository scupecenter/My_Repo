import {
  Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmOperationsService } from './om-operations.service';

/** O&M operations (999741, PR5): PM/CM/EM faults, dispatch and SLA. Off by default. */
@Controller()
export class OmOperationsController {
  constructor(private readonly svc: OmOperationsService) {}

  @Get('settings/om-operations')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings/om-operations')
  async putSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get('om/faults')
  listFaults(@Query() query: unknown) {
    return this.svc.listFaults(query);
  }

  @Post('om/faults')
  createFault(@Body() body: unknown) {
    return this.svc.createFault(body);
  }

  @Patch('om/faults/:id')
  @HttpCode(200)
  transitionFault(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.transitionFault(id, body);
  }

  @Get('om/faults/:id/events')
  faultEvents(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.faultEvents(id);
  }
}
