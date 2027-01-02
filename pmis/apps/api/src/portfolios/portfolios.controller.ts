import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PortfolioDetailDto, PortfolioSummaryDto, PortfoliosService } from './portfolios.service';

/** FT-02 (0.15.4253): portfolios — named groupings of sites with a roll-up grid and portfolio-level status updates. */
@Controller()
export class PortfoliosController {
  constructor(private readonly portfolios: PortfoliosService) {}

  @Get('portfolios')
  list(@Auth() auth: AuthContext): Promise<{ items: PortfolioSummaryDto[] }> {
    return this.portfolios.list(auth);
  }

  @Post('portfolios')
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PortfolioDetailDto> {
    const r = await this.portfolios.create(auth, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('portfolios/:id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<PortfolioDetailDto> {
    const r = await this.portfolios.get(auth, id);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Patch('portfolios/:id')
  @HttpCode(200)
  async update(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PortfolioDetailDto> {
    const r = await this.portfolios.update(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Delete('portfolios/:id')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    return this.portfolios.remove(auth, id);
  }

  @Post('portfolios/:id/sites')
  @HttpCode(200)
  addSite(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<PortfolioDetailDto> {
    return this.portfolios.addSite(auth, id, body);
  }

  @Patch('portfolios/:id/sites/:siteId')
  @HttpCode(200)
  setSite(@Auth() auth: AuthContext, @Param('id') id: string, @Param('siteId') siteId: string, @Body() body: unknown): Promise<PortfolioDetailDto> {
    return this.portfolios.setSite(auth, id, siteId, body);
  }

  @Delete('portfolios/:id/sites/:siteId')
  @HttpCode(204)
  removeSite(@Auth() auth: AuthContext, @Param('id') id: string, @Param('siteId') siteId: string): Promise<void> {
    return this.portfolios.removeSite(auth, id, siteId);
  }

  @Post('portfolios/:id/status-updates')
  @HttpCode(201)
  postStatus(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<PortfolioDetailDto> {
    return this.portfolios.postStatus(auth, id, body);
  }
}
