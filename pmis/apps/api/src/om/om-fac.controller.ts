import {
  Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmFacService } from './om-fac.service';

/** O&M FAC/costs (999737, PR7): FAC, retention, warranty routing, CAPEX/OPEX. */
@Controller()
export class OmFacController {
  constructor(private readonly svc: OmFacService) {}

  @Get('settings/om-fac')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings/om-fac')
  async putSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get('om/policy-single-source')
  policySingleSource() { return this.svc.policySingleSource(); }

  @Post('om/policy-converge')
  @HttpCode(200)
  policyConverge(@Body() body: unknown) { return this.svc.policyConverge(body); }

  @Post('om/fac')
  createFac(@Body() body: unknown) {
    return this.svc.createFac(body);
  }

  @Patch('om/fac/:id')
  @HttpCode(200)
  issueFac(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.issueFac(id, body);
  }

  @Post('om/retention-releases')
  requestRetention(@Body() body: unknown) {
    return this.svc.requestRetention(body);
  }

  @Patch('om/retention-releases/:id')
  @HttpCode(200)
  decideRetention(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.decideRetention(id, body);
  }

  @Post('om/faults/:id/routing')
  @HttpCode(200)
  warrantyRoute(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.warrantyRoute(id);
  }

  @Post('om/cost-lines')
  createCostLine(@Body() body: unknown) {
    return this.svc.createCostLine(body);
  }

  @Patch('om/cost-lines/:id')
  @HttpCode(200)
  closeCostLine(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.closeCostLine(id, body);
  }

  @Get('om/cost-summary')
  costSummary(@Query() query: unknown) {
    return this.svc.costSummary(query);
  }
}
