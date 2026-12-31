import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { GisService } from './gis.service';

/**
 * ISDP-08 GIS network layer (contract 0.15.12308, migration 12308): project -> network -> site
 * over the merged map and geofence. The session guard is global; the database doors check the
 * sites permission grid and the caller's regions on every call.
 */
@Controller()
export class GisController {
  constructor(private readonly svc: GisService) {}

  // FEAT-05 network inventory
  @Get('network/inventory')
  @Header('Cache-Control', 'no-store')
  netInventory(@Auth() auth: AuthContext) { return this.svc.netInventory(auth); }
  @Post('network/nodes') @HttpCode(200)
  netNode(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netSave(auth, 'nodes', body);
  }
  @Post('network/ports') @HttpCode(200)
  netPort(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netSave(auth, 'ports', body);
  }
  @Post('network/links') @HttpCode(200)
  netLink(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netSave(auth, 'links', body);
  }
  @Post('network/cells') @HttpCode(200)
  netCell(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netSave(auth, 'cells', body);
  }
  @Post('network/cells/import') @HttpCode(200)
  netCellImport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netCellImport(auth, body);
  }
  @Post('network/ip-allocations') @HttpCode(200)
  netIp(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.netSave(auth, 'ip-allocations', body);
  }
  @Get('network/impact/:kind/:id')
  netImpact(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.netImpact(auth, id);
  }
  @Get('network/trace')
  netTrace(@Auth() auth: AuthContext, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.netTrace(auth, from, to);
  }
  @Get('network/reconcile')
  netReconcile(@Auth() auth: AuthContext) { return this.svc.netReconcile(auth); }
  @Post('network/sites/:siteId/state') @HttpCode(200)
  netSiteState(@Auth() auth: AuthContext, @Param('siteId') siteId: string,
    @Body() body: unknown) { return this.svc.netSiteState(auth, siteId, body); }

  @Get('gis/overview')
  @Header('Cache-Control', 'no-store')
  overview(@Auth() auth: AuthContext, @Query('project_code') projectCode?: string) {
    return this.svc.overview(auth, projectCode || undefined);
  }

  @Post('gis/networks')
  @HttpCode(201)
  createNetwork(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveNetwork(auth, undefined, body);
  }

  @Put('gis/networks/:id')
  saveNetwork(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveNetwork(auth, id, body);
  }

  @Post('gis/networks/:id/sites')
  @HttpCode(200)
  assignSites(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.assignSites(auth, id, body);
  }

  @Delete('gis/networks/:id/sites/:siteId')
  unassignSite(@Auth() auth: AuthContext, @Param('id') id: string, @Param('siteId') siteId: string) {
    return this.svc.unassignSite(auth, id, siteId);
  }

  @Put('gis/layers')
  saveLayers(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveLayers(auth, body);
  }

  @Get('gis/route')
  @Header('Cache-Control', 'no-store')
  route(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.route(auth, q);
  }

  @Post('gis/field-collections')
  @HttpCode(201)
  collect(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.collect(auth, body);
  }

  @Get('gis/field-collections')
  @Header('Cache-Control', 'no-store')
  collections(@Auth() auth: AuthContext, @Query('state') state?: string) {
    return this.svc.collections(auth, state || undefined);
  }

  @Post('gis/field-collections/:id/review')
  @HttpCode(200)
  review(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.review(auth, id, body);
  }

  @Get('gis/report')
  async report(
    @Auth() auth: AuthContext,
    @Query('project_code') projectCode: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rows = await this.svc.report(auth, projectCode || undefined);
    if (format === 'csv') {
      downloadHeaders(res, { name: 'gis-report.csv', contentType: 'text/csv; charset=utf-8' });
      return GisService.toCsv(rows);
    }
    return { rows };
  }

  @Post('gis/ai-drafts')
  @HttpCode(201)
  aiDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.aiDraft(auth, body);
  }

  @Post('gis/ai-drafts/:id/decide')
  @HttpCode(200)
  aiDecide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.aiDecide(auth, id, body);
  }
}
