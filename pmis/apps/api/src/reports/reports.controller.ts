import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ReportDesignsService } from './report-designs.service';
import { ReportsService } from './reports.service';

/**
 * Report Center (contract 0.15.10810): the ready report library and a run, plus saved designs. Reads only through the register screens' own read path,
 * except the designs, which store options only (no figures) and are private or shared read only.
 * `GET /reports/ready` is the ready-report catalogue: `GET /reports/library` already belongs to the report library organisation (folders and tags),
 * so the ready reports live under their own path and the two never collide.
 */
@Controller()
export class ReportsController {
  constructor(private readonly svc: ReportsService, private readonly designs: ReportDesignsService) {}

  @Get('reports/ready')
  library() {
    return this.svc.library();
  }

  /** Admin catalogue (11010): add, enable, disable and remove catalogue entries over the same report_key. Off by default. */
  @Get('reports/catalogue')
  catalogue() { return this.svc.catalogueList(); }

  @Put('reports/catalogue')
  catalogueSave(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.catalogueSave(auth, body); }

  @Delete('reports/catalogue/:key')
  @HttpCode(204)
  async catalogueRemove(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown): Promise<void> {
    await this.svc.catalogueRemove(auth, key, body);
  }

  @Post('reports/ready/:key/run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
  }

  /** Saved designs of a report: the caller's own and the shared ones of other people. Options only, no figures. */
  @Get('reports/designs')
  listDesigns(@Query('report_key') key?: string) {
    return this.designs.list(key);
  }

  /** One click (10980): report/template from a saved view; off by default in Settings. */
  @Post('reports/designs/from-view')
  @HttpCode(200)
  designFromView(@Body() body: unknown) {
    return this.designs.fromView(body);
  }

  @Put('reports/designs')
  saveDesign(@Body() body: unknown) {
    return this.designs.save(body);
  }

  @Delete('reports/designs/:id')
  @HttpCode(204)
  async removeDesign(@Param('id') id: string): Promise<void> {
    await this.designs.remove(id);
  }
}
