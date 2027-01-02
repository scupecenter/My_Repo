import { ExportAction } from '../security/export-lock';
import {Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Res, StreamableFile} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardService } from './dashboard.service';
import { DashboardExtrasService } from './dashboard-extras.service';
import { ProjectStatusService } from './project-status.service';
import { DashboardActivityService } from './dashboard-activity.service';
import { DashboardSparklinesService } from './dashboard-sparklines.service';
import { SiteMapService } from '../sites/site-map.service';
import { downloadHeaders } from '../documents/naming';
import { DashboardAlertsStripService } from './dashboard-alerts-strip.service';

/** The main dashboard and Project Status (contract tags `dashboard` and `project-status`, 0.7.2; 0.11.0 for the owner answers Q118 to Q127; 0.12.7 for P2 of the answers of 2026-11-04). */
@Controller()
export class DashboardController {
  constructor(
    private readonly dash: DashboardService,
    private readonly ps: ProjectStatusService,
    private readonly map: SiteMapService,
    private readonly extras: DashboardExtrasService,
    private readonly activity: DashboardActivityService,
    private readonly sparks: DashboardSparklinesService,
    private readonly strip: DashboardAlertsStripService,
  ) {}

  /** FINAL-D3: the one alerts strip (expiries, failed jobs, link health), derived and read only. */
  @Get('dashboard/alerts-strip')
  alertsStrip() {
    return this.strip.strip();
  }

  @Get('dashboard')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.dash.get(auth, q);
  }

  /** F13 (contract 0.15.16): the risk matrix, data quality, swap and relocation and decisions, limited to the caller's regions and modules. */
  @Get('dashboard/extras')
  @Header('Cache-Control', 'no-store')
  dashboardExtras(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.extras.get(auth, q);
  }

  /** OV-12 / SC-10 (contract 0.14.5): the sites of the dashboard map, limited to dashboard.view ∩ sites.view regions. */
  @Get('dashboard/site-map')
  @Header('Cache-Control', 'no-store')
  siteMap(@Query() q: Record<string, unknown>) {
    return this.map.get(q);
  }

  /** Item 9 (contract 0.15.803): deliveries, approvals and issues per day of the last 12 months. */
  @Get('dashboard/activity-calendar')
  @Header('Cache-Control', 'no-store')
  activityCalendar() {
    return this.activity.get();
  }

  /** Item 10 (contract 0.15.804): the last 12 weekly points of progress, whole project and per region. */
  @Get('dashboard/sparklines')
  @Header('Cache-Control', 'no-store')
  sparklines() {
    return this.sparks.get();
  }

  @ExportAction()
  @Get('dashboard/export')
  async export(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const f = await this.dash.export(auth, q);
    downloadHeaders(res, { name: f.filename, contentType: f.contentType });
    return new StreamableFile(f.body);
  }

  /** Q116: the pipeline style (A rings, B flat segmented track), read by anyone who can see the dashboard. The restore of dashboard.pipeline_variant reads here: the PUT takes the variant, the GET /dashboard returns it only inside meta. */
  @Get('dashboard/pipeline-variant')
  getPipelineVariant() {
    return this.dash.getPipelineVariant();
  }

  /** Q116: the pipeline style (A rings, B flat segmented track), set by a System Admin or a dashboard administer holder. */
  @Put('dashboard/pipeline-variant')
  setPipelineVariant(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.dash.setPipelineVariant(auth, body);
  }

  @Get('project-status')
  projectStatus(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.ps.get(auth, q);
  }

  @Get('project-status/snapshots')
  snapshots(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.ps.snapshots(auth, q);
  }

  @Get('project-status/manual-items')
  manualItems() {
    return this.ps.manualItems();
  }

  @Post('project-status/manual-items/:item_code/values')
  @HttpCode(201)
  addManualValue(@Auth() auth: AuthContext, @Param('item_code') item: string, @Body() body: unknown) {
    return this.ps.addManualValue(auth, item, body);
  }

  @Post('project-status/manual-items/:item_code/plan')
  @HttpCode(201)
  setManualPlan(@Auth() auth: AuthContext, @Param('item_code') item: string, @Body() body: unknown) {
    return this.ps.setManualPlan(auth, item, body);
  }
}
