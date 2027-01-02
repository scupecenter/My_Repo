import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ReportTemplatesService } from './report-templates.service';

/**
 * C1-2 (migration 10261): report definition templates.
 * GET /reports/templates lists the templates the caller may use (defaults first); a template is a
 * complete saved report definition a report is created from in one click. Instantiating creates the
 * caller's own saved view through sv_save, so a template never widens what anyone gets. Managing
 * templates needs the reports.manage_templates action; every write needs a reason and is audited.
 * A template is archived, never deleted.
 */
@Controller('reports/templates')
export class ReportTemplatesController {
  constructor(private readonly svc: ReportTemplatesService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Get('default')
  getDefault(@Query('scope_type') scopeType: string, @Query('scope_key') scopeKey: string) {
    return this.svc.default(scopeType, scopeKey);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Get(':id/versions')
  versions(@Param('id') id: string) {
    return this.svc.versions(id);
  }

  @Get(':id/uses')
  uses(@Param('id') id: string) {
    return this.svc.uses(id);
  }

  @Post()
  @HttpCode(200)
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.publish(id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.archive(id, body);
  }

  @Post(':id/instantiate')
  @HttpCode(201)
  instantiate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.instantiate(id, body);
  }

  @Post(':id/reapply')
  @HttpCode(200)
  reapply(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.reapply(id, body);
  }

  @Post('default')
  @HttpCode(200)
  setDefault(@Body() body: unknown) {
    return this.svc.setDefault(body);
  }
}
