import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ProgramsService } from './programs.service';

/**
 * Programs (Master item 189, migration 202612311200): the optional grouping layer
 * over projects, beside portfolios / portfolio-insight / pmo-benefits.
 * A project works under its Portfolio with no program; detach is NULL only.
 */
@Controller('programs')
export class ProgramsController {
  constructor(private readonly programs: ProgramsService) {}

  private tag(res: Response, r: Record<string, unknown>) {
    if (typeof r.row_version === 'number') res.setHeader('ETag', etagHeader(r.row_version));
  }

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.programs.list(auth);
  }

  @Post()
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.programs.create(auth, body);
    this.tag(res, r);
    return r;
  }

  @Post('assignment-scope')
  @HttpCode(200)
  assignmentScope(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.programs.assignmentScope(auth, body);
  }

  @Get('portfolio/:portfolioId/rollup')
  portfolioRollup(@Auth() auth: AuthContext, @Param('portfolioId') portfolioId: string) {
    return this.programs.portfolioRollup(auth, portfolioId);
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.programs.get(auth, id);
    this.tag(res, r);
    return r;
  }

  @Put(':id')
  async update(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.programs.update(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post(':id/projects')
  @HttpCode(200)
  attach(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.programs.attach(auth, id, body);
  }

  @Post(':id/projects/remove')
  @HttpCode(200)
  detach(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.programs.detach(auth, id, body);
  }

  @Get(':id/scope')
  scope(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.programs.scope(auth, id);
  }

  @Post(':id/escalate')
  @HttpCode(200)
  escalate(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.programs.escalate(auth, id, body);
  }
}
