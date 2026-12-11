import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SettingsScreensService } from './settings-screens.service';

/** DLP, idle-task alert, notification policy (contract tag `settings`, 0.15.61, migration 0145) and the table display defaults (0.15.68, migration 0148). The session guard is global; the database checks the rights. */
@Controller('settings')
export class SettingsScreensController {
  constructor(private readonly screens: SettingsScreensService) {}

  @Get('dlp')
  dlp() {
    return this.screens.dlp();
  }

  @Post('dlp/versions')
  @HttpCode(201)
  publishDlp(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.screens.publishDlp(auth, body);
  }

  @Get('idle-task-alert')
  async idle(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.idle();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('idle-task-alert')
  async setIdle(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setIdle(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('expiry-radar')
  async expiryRadar(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.expiryRadar();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('expiry-radar')
  async setExpiryRadar(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setExpiryRadar(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('table-display')
  async tableDisplay(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.tableDisplay();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('table-display')
  async setTableDisplay(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setTableDisplay(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('ui-features')
  async uiFeatures(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.uiFeatures();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('ui-features')
  async setUiFeatures(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setUiFeatures(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('notification-policy/catalogue')
  catalogue() {
    return this.screens.catalogue();
  }

  @Get('notification-policy')
  async policy(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.policy();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('notification-policy')
  async setPolicy(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setPolicy(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** ENG-24 (3030): the unified notifications switch, off by default; System Admin only, a reason, a step-up and If-Match. */
  @Get('notifications-module')
  notificationsModule() {
    return this.screens.notificationsModule();
  }

  @Put('notifications-module')
  async setNotificationsModule(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setNotificationsModule(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** GET /settings/search (C2-2, migration 10341): the deep settings search, server-side with pagination. */
  @Get('search')
  search(
    @Query('q') q: string | undefined,
    @Query('changed_only') changedOnly: string | undefined,
    @Query('limit') limit: string | undefined,
    @Query('offset') offset: string | undefined,
  ) {
    return this.screens.searchSettings(q ?? '', changedOnly === 'true', Number(limit ?? 20), Number(offset ?? 0));
  }

  // ------------------------------------------------------------------ settings reset (C2-3, migration 10340)
  /** GET /settings/reset-catalogue: every resettable setting with its shipped value (the read-only defaults reference). */
  @Get('reset-catalogue')
  resetCatalogue() {
    return this.screens.resetCatalogue();
  }

  /** GET /settings/sections/:id/reset-preview: the dry run of a section reset (what would change, with the value now and the shipped value). */
  @Get('sections/:id/reset-preview')
  resetSectionPreview(@Param('id') id: string) {
    return this.screens.resetSectionPreview(id);
  }

  /** POST /settings/sections/:id/reset: restore one section to its shipped values. The body holds only the mandatory reason. */
  @Post('sections/:id/reset')
  resetSection(@Param('id') id: string, @Body() body: unknown) {
    return this.screens.resetSection(id, body);
  }

  /** GET /settings/reset-all-preview: the dry run of a system reset, every section with its entries. */
  @Get('reset-all-preview')
  resetAllPreview() {
    return this.screens.resetAllPreview();
  }

  /** POST /settings/reset-all: restore every section to its shipped values (System Admin, step-up, reason, gate key). */
  @Post('reset-all')
  resetAll(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.screens.resetAll(auth, body);
  }

  /** GET /settings/allow-system-reset: whether a System Admin may reset all settings at once. */
  @Get('allow-system-reset')
  allowSystemReset() {
    return this.screens.allowSystemReset();
  }

  /** PUT /settings/allow-system-reset: allow or forbid a system reset (System Admin, reason). */
  @Put('allow-system-reset')
  setAllowSystemReset(@Body() body: unknown) {
    return this.screens.setAllowSystemReset(body);
  }
}
