import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DrillDownService } from './drill-down.service';

@Controller('reports/drill-down')
export class DrillDownController {
  constructor(private readonly service: DrillDownService) {}

  /** Opens a drill-down from a report: the linked records of one record (grants re-checked, audited). */
  @Post('open')
  @HttpCode(200)
  open(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.service.open(auth, body);
  }

  /** A record summary for the tooltip (grants re-checked; 404 when hidden, so the tooltip stays hidden). */
  @Get('summary')
  summary(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.service.summary(auth, q);
  }

  /** The caller's own view state for a report (active cross-filters, named sets, opted-out elements). */
  @Get('view-state')
  viewState(@Query('report_id') reportId: string) {
    return this.service.viewState(reportId);
  }

  /** Saves the caller's own view state for a report. */
  @Post('view-state')
  @HttpCode(200)
  saveViewState(@Body() body: unknown) {
    return this.service.saveViewState(body);
  }

  /** The caller's own saved drill queries for a report, newest first. */
  @Get('queries')
  listQueries(@Query('report_id') reportId: string) {
    return this.service.listQueries(reportId);
  }

  /** Creates or edits the caller's own saved drill query. */
  @Post('queries')
  saveQuery(@Body() body: unknown) {
    return this.service.saveQuery(body);
  }

  /** Deletes the caller's own saved drill query. */
  @Post('queries/:id/delete')
  @HttpCode(200)
  deleteQuery(@Param('id') id: string) {
    return this.service.deleteQuery(id);
  }

  /** Runs a visual drill query over the report's own register (grants re-checked, row limit, audited). */
  @Post('query/run')
  @HttpCode(200)
  runQuery(@Body() body: unknown) {
    return this.service.runQuery(body);
  }
}
