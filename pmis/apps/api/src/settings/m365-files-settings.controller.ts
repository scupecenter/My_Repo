import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { M365FilesService } from '../integrations/m365-files.service';

/**
 * SharePoint / OneDrive files (migration 99966; System Admin): connection test, files and
 * folders, copy/move/rename/delete, permissions, sharing links, record links and the
 * decision-document link. Kind is 'sharepoint' or 'onedrive'; off until an admin enables it.
 */
@Controller('settings/integrations/external/:kind/files')
export class M365FilesController {
  constructor(private readonly svc: M365FilesService) {}

  @Post('test')
  @HttpCode(200)
  test(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.testConnection(kind, body);
  }

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status(@Param('kind') kind: string) {
    return this.svc.connectionStatus(kind);
  }

  @Get('items')
  @Header('Cache-Control', 'no-store')
  items(@Param('kind') kind: string, @Query('path') path: string | undefined,
    @Query('parent_item_id') parentItemId: string | undefined) {
    return this.svc.listItems(kind, path, parentItemId);
  }

  @Get('items/:itemId')
  @Header('Cache-Control', 'no-store')
  item(@Param('kind') kind: string, @Param('itemId') itemId: string) {
    return this.svc.getItem(kind, itemId);
  }

  @Post('folders')
  createFolder(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.createFolder(kind, body);
  }

  @Post('upload')
  upload(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.upload(kind, body);
  }

  @Get('items/:itemId/download')
  @Header('Cache-Control', 'no-store')
  download(@Param('kind') kind: string, @Param('itemId') itemId: string) {
    return this.svc.download(kind, itemId);
  }

  @Post('items/:itemId/copy')
  @HttpCode(200)
  copy(@Param('kind') kind: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.copyItem(kind, itemId, body);
  }

  @Patch('items/:itemId')
  patchItem(@Param('kind') kind: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.patchItem(kind, itemId, body);
  }

  @Delete('items/:itemId')
  @HttpCode(200)
  deleteItem(@Param('kind') kind: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.deleteItem(kind, itemId, body);
  }

  @Get('items/:itemId/permissions')
  @Header('Cache-Control', 'no-store')
  permissions(@Param('kind') kind: string, @Param('itemId') itemId: string) {
    return this.svc.listPermissions(kind, itemId);
  }

  @Post('items/:itemId/invite')
  @HttpCode(200)
  invite(@Param('kind') kind: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.invite(kind, itemId, body);
  }

  @Post('items/:itemId/share-link')
  @HttpCode(200)
  shareLink(@Param('kind') kind: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.shareLink(kind, itemId, body);
  }

  @Delete('items/:itemId/permissions/:permissionId')
  @HttpCode(200)
  deletePermission(@Param('kind') kind: string, @Param('itemId') itemId: string,
    @Param('permissionId') permissionId: string, @Body() body: unknown) {
    return this.svc.deletePermission(kind, itemId, permissionId, body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  links(@Param('kind') kind: string) {
    return this.svc.listLinks(kind);
  }

  @Post('links')
  link(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.linkItem(kind, body);
  }

  @Delete('links/:linkId')
  @HttpCode(200)
  unlink(@Param('kind') kind: string, @Param('linkId') linkId: string, @Body() body: unknown) {
    return this.svc.unlink(kind, linkId, body);
  }

  @Post('decisions/:decisionId/link-document')
  @HttpCode(200)
  linkDecision(@Param('kind') kind: string, @Param('decisionId') decisionId: string, @Body() body: unknown) {
    return this.svc.linkDecisionDocument(kind, decisionId, body);
  }

  @Post('decisions/queue/process')
  @HttpCode(200)
  processQueue(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.processDecisionQueue(kind, body);
  }

  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.oauthStart(kind, body);
  }

  @Post('oauth/callback')
  @HttpCode(200)
  oauthCallback(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.oauthCallback(kind, body);
  }

  @Get('mobile-summary')
  @Header('Cache-Control', 'no-store')
  mobileSummary(@Param('kind') kind: string) {
    return this.svc.mobileSummary(kind);
  }

  @Get('report-center')
  @Header('Cache-Control', 'no-store')
  reportCenter(@Param('kind') kind: string) {
    return this.svc.reportCenter(kind);
  }

  @Get('events')
  @Header('Cache-Control', 'no-store')
  events(@Param('kind') kind: string) {
    return this.svc.listEvents(kind);
  }

  @Get('libraries')
  @Header('Cache-Control', 'no-store')
  libraries(@Param('kind') kind: string) {
    return this.svc.listLibraries(kind);
  }

  @Post('default-folders')
  @HttpCode(200)
  defaultFolders(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.provisionDefaultFolders(kind, body);
  }

  @Post('synchronization')
  @HttpCode(200)
  synchronization(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.synchronize(kind, body);
  }

  @Post('roundtrip')
  @HttpCode(200)
  roundtrip(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.roundtrip(kind, body);
  }
}
