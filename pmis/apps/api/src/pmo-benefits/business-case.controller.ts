import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoBusinessCaseService } from './business-case.service';

/** Business-case settings (contract tag `settings`, migration 11624): stored, guarded, off by default. */
@Controller('settings')
export class PmoBusinessCaseSettingsController {
  constructor(private readonly svc: PmoBusinessCaseService) {}

  @Get('pmo-business-case')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('pmo-business-case')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

/** Unified business case, value economics, leakage and PIR (migration 11624). */
@Controller('pmo-business-cases')
export class PmoBusinessCasesController {
  constructor(private readonly svc: PmoBusinessCaseService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Get('ai-drafts')
  listAiDrafts(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.listAiDrafts(auth, q);
  }

  @Post('ai-drafts') @HttpCode(201)
  createAiDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createAiDraft(auth, body);
  }

  @Post('ai-drafts/:id/decide') @HttpCode(200)
  decideAiDraft(@Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.decideAiDraft(auth, id, ifMatch, body);
  }

  @Get('benefit-dashboard')
  benefitDashboard(@Auth() auth: AuthContext) {
    return this.svc.benefitDashboard(auth);
  }

  @Get('leakage-register')
  leakageRegister(@Auth() auth: AuthContext) {
    return this.svc.leakageRegister(auth);
  }

  @Get(':id')
  async one(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth, id);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Post() @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.create(auth, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put(':id')
  async update(@Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.update(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Post(':id/decide') @HttpCode(200)
  async decide(@Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.decide(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }
}
