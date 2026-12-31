import {
  Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Res,
  StreamableFile, UploadedFile as Upload, UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { UploadInterceptor, type UploadedFile } from '../imports/upload.interceptor';
import { ASSETS_XLSX_MIME, AssetsService } from './assets.service';

/**
 * Asset register (999611): REL-14 list/detail/CRUD/transition/tree/history/
 * import/export, REL-15 reconciliation, REL-16 PM plans and meter readings,
 * REL-24 disposal proposals and decisions. The settings switches ship OFF;
 * while off the doors answer not_found.
 */
@Controller('assets')
export class AssetsController {
  constructor(private readonly svc: AssetsService) {}

  @Get('settings')
  settings(@Auth() auth: AuthContext) {
    return this.svc.settingsState(auth);
  }

  @Put('settings')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSettings(auth, body);
  }

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query('status') status?: string,
    @Query('asset_class') assetClass?: string,
    @Query('site_id') siteId?: string,
    @Query('project_id') projectId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.svc.list(auth, {
      status, asset_class: assetClass, site_id: siteId,
      project_id: projectId, search, limit, offset,
    });
  }

  @Get('tree')
  tree(@Auth() auth: AuthContext, @Query('root') root?: string) {
    return this.svc.tree(auth, root);
  }

  @Get('reconcile')
  reconcile(@Auth() auth: AuthContext) {
    return this.svc.reconcile(auth);
  }

  @Get('template')
  async template(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.svc.template(auth);
    downloadHeaders(res, { name: fileName, contentType: ASSETS_XLSX_MIME });
    return new StreamableFile(buffer);
  }

  @Get('export')
  async exportWorkbook(
    @Auth() auth: AuthContext,
    @Query('status') status: string | undefined,
    @Query('asset_class') assetClass: string | undefined,
    @Query('site_id') siteId: string | undefined,
    @Query('search') search: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.svc.exportWorkbook(auth, {
      status, asset_class: assetClass, site_id: siteId, search,
    });
    downloadHeaders(res, { name: fileName, contentType: ASSETS_XLSX_MIME });
    return new StreamableFile(buffer);
  }

  @Post('import')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  importWorkbook(
    @Auth() auth: AuthContext,
    @Upload() file: UploadedFile | undefined,
    @Body() body: { reason?: unknown },
  ) {
    return this.svc.importWorkbook(auth, file, body?.reason);
  }

  @Get('pm-plans')
  pmPlans(@Auth() auth: AuthContext, @Query('asset_id') assetId?: string) {
    return this.svc.pmPlans(auth, assetId);
  }

  @Post('pm-plans')
  savePmPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.savePmPlan(auth, body);
  }

  @HttpCode(200)
  @Post('pm-plans/:id/complete')
  completePmPlan(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.completePmPlan(auth, id, body);
  }

  // FEAT-19 software compliance and configuration backup
  @Get('software')
  assetSoftware(@Auth() auth: AuthContext) { return this.svc.assetSoftware(auth); }
  @HttpCode(200)
  @Post('software/catalogue')
  softwareCatalogue(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.softwareCatalogueSave(auth, body);
  }
  @HttpCode(200)
  @Post('software/assign')
  assetSoftwareAssign(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assetSoftwareAssign(auth, body);
  }
  @HttpCode(200)
  @Post('software/support-contract-assets')
  supportContractAsset(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.supportContractAssetLink(auth, body);
  }
  @HttpCode(200)
  @Post(':id/configs')
  assetConfig(@Auth() auth: AuthContext, @Param('id') id: string,
    @Body() body: unknown) { return this.svc.assetConfigSave(auth, id, body); }

  @Get('disposal-requests')
  disposalList(@Auth() auth: AuthContext) {
    return this.svc.disposalList(auth);
  }

  @Post('disposal-requests')
  proposeDisposal(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.proposeDisposal(auth, body);
  }

  @HttpCode(200)
  @Post('disposal-requests/:id/decide')
  decideDisposal(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.decideDisposal(auth, id, body);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.get(auth, id);
  }

  @Post()
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.create(auth, body);
  }

  @Patch(':id')
  patch(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.patch(auth, id, body);
  }

  @HttpCode(200)
  @Post(':id/transition')
  transition(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.transition(auth, id, body);
  }

  @Get(':id/history')
  history(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.history(auth, id);
  }

  @HttpCode(200)
  @Post(':id/meter-readings')
  meterReading(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.meterReading(auth, id, body);
  }
}
