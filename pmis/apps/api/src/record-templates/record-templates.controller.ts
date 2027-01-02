import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { RecordTemplatesService } from './record-templates.service';

/** Personal record templates (contract 0.15.621). Everything here is the caller's own. */
@Controller('record-templates')
export class RecordTemplatesController {
  constructor(private readonly svc: RecordTemplatesService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
  }

  @Post()
  @HttpCode(201)
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.svc.archive(id);
  }

  /** Migration 10031 (M5-3), scoped by 10501 (C5-3): the default template of the caller for a register or one record type of it. */
  @Post(':id/default')
  @HttpCode(200)
  setDefault(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.setDefault(id, body);
  }

  /** Migration 10501 (C5-3): the resolved default and the inheritance chain for a register and record type. */
  @Get('resolved-default')
  resolvedDefault(@Query() q: Record<string, unknown>) {
    return this.svc.resolvedDefault(q);
  }

  /** Migration 10501 (C5-3): report that a default filled a form (use count and audit). */
  @Post('applied')
  @HttpCode(200)
  markApplied(@Body() body: unknown) {
    return this.svc.markApplied(body);
  }

  /** Migration 10031 (M5-3): clear the caller's default for a register. */
  @Post('clear-default')
  @HttpCode(200)
  clearDefault(@Body() body: unknown) {
    return this.svc.clearDefault(body);
  }

  /** Migration 10031 (M5-3): the program-level default of a register, if one is set. */
  @Get('project-default')
  projectDefault(@Query() q: Record<string, unknown>) {
    return this.svc.projectDefault(q);
  }

  /** Migration 10031 (M5-3): set the program-level default of a register (System Admin). */
  @Post('project-default')
  @HttpCode(200)
  setProjectDefault(@Body() body: unknown) {
    return this.svc.setProjectDefault(body);
  }

  /** Migration 10031 (M5-3): clear the program-level default of a register (System Admin). */
  @Post('project-default/clear')
  @HttpCode(200)
  clearProjectDefault(@Body() body: unknown) {
    return this.svc.clearProjectDefault(body);
  }

  /** Migration 10501 (C5-3): the portfolio default inherited by projects, for a register and record type. */
  @Get('portfolio-default')
  portfolioDefault(@Query() q: Record<string, unknown>) {
    return this.svc.portfolioDefault(q);
  }

  /** Migration 10501 (C5-3): every portfolio default of a register, both scopes. */
  @Get('portfolio-defaults')
  portfolioDefaults(@Query() q: Record<string, unknown>) {
    return this.svc.portfolioDefaults(q);
  }

  /** Migration 10501 (C5-3): set the portfolio default of a register or record type (System Admin). */
  @Post('portfolio-default')
  @HttpCode(200)
  setPortfolioDefault(@Body() body: unknown) {
    return this.svc.setPortfolioDefault(body);
  }

  /** Migration 10501 (C5-3): clear a portfolio default of one scope (System Admin). */
  @Post('portfolio-default/clear')
  @HttpCode(200)
  clearPortfolioDefault(@Body() body: unknown) {
    return this.svc.clearPortfolioDefault(body);
  }
}
