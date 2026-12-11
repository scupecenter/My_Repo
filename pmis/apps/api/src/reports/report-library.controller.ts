import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ReportLibraryService } from './report-library.service';

/**
 * C1-1 (migration 10260): report library organisation — folders and tags.
 * GET /reports/library returns folders, tags and the reports the caller may read in one call; the
 * folder tree is nested by the API from the flat rows the database returns. Managing folders or tags
 * needs the reports.manage_folders action (the database enforces it); every write needs a reason and
 * is audited. A report the caller may not read answers 404, exactly like GET /saved-views/{id}.
 */
@Controller('reports/library')
export class ReportLibraryController {
  constructor(private readonly svc: ReportLibraryService) {}

  @Get()
  library(@Query() q: Record<string, unknown>) {
    return this.svc.library(q);
  }

  @Get('suggest')
  suggest(@Query('report_id') reportId: string) {
    return this.svc.suggest(reportId);
  }

  @Post('folders')
  @HttpCode(200)
  saveFolder(@Body() body: unknown) {
    return this.svc.saveFolder(body);
  }

  @Post('folders/:id/delete')
  @HttpCode(200)
  deleteFolder(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteFolder(id, body);
  }

  @Post('tags')
  @HttpCode(200)
  saveTag(@Body() body: unknown) {
    return this.svc.saveTag(body);
  }

  @Post('tags/merge')
  @HttpCode(200)
  mergeTags(@Body() body: unknown) {
    return this.svc.mergeTags(body);
  }

  @Post('tags/:id/delete')
  @HttpCode(200)
  deleteTag(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteTag(id, body);
  }

  @Post('assign-folder')
  @HttpCode(200)
  assignFolder(@Body() body: unknown) {
    return this.svc.assignFolder(body);
  }

  @Post('assign-tags')
  @HttpCode(200)
  assignTags(@Body() body: unknown) {
    return this.svc.assignTags(body);
  }
}
