import {
  Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmWorkspaceReadinessService } from './om-workspace-readiness.service';

/** O&M workspace (999744, PR8): switcher, Site Hub, mobile, QR, sharing, readiness. */
@Controller()
export class OmWorkspaceReadinessController {
  constructor(private readonly svc: OmWorkspaceReadinessService) {}

  @Get('settings/om-workspace')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings/om-workspace')
  async putSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get('om/workspaces')
  workspaceList() {
    return this.svc.workspaceList();
  }

  @Post('om/workspaces')
  @HttpCode(200)
  workspaceSwitch(@Body() body: unknown) {
    return this.svc.workspaceSwitch(body);
  }

  @Get('om/site-hub')
  siteHub(@Query() query: unknown) {
    return this.svc.siteHub(query);
  }

  @Get('om/mobile-delta')
  mobileDelta(@Query() query: unknown) {
    return this.svc.mobileDelta(query);
  }

  @Post('om/mobile-acks')
  @HttpCode(200)
  mobileAck(@Body() body: unknown) {
    return this.svc.mobileAck(body);
  }

  @Get('om/shares')
  sharesList(@Query() query: unknown) {
    return this.svc.sharesList(query);
  }

  @Post('om/shares')
  shareCreate(@Body() body: unknown) {
    return this.svc.shareCreate(body);
  }

  @Post('om/readiness-gates')
  readinessCreate(@Body() body: unknown) {
    return this.svc.readinessCreate(body);
  }

  @Patch('om/readiness-gates/:id')
  @HttpCode(200)
  readinessDecide(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.readinessDecide(id, body);
  }
}
