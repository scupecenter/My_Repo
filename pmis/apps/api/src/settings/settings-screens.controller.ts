import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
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

  @Get('credential-rotation-health')
  credentialRotationHealth() {
    return this.screens.credentialRotationHealth();
  }

  @Get('security/preflight')
  securityPreflight() {
    return this.screens.securityPreflight();
  }

  @Post('credential-rotation/record')
  @HttpCode(200)
  recordCredentialRotation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.screens.recordCredentialRotation(auth, body);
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

  /** K-4 (10600): the one-click grant switch, off by default; System Admin only, a reason, a step-up and If-Match. */
  @Get('one-click-grant')
  async oneClickGrant(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.oneClickGrant();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('one-click-grant')
  async setOneClickGrant(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setOneClickGrant(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('due-date-escalation')
  async dueDateEscalation(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.dueDateEscalation();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('due-date-escalation')
  async setDueDateEscalation(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setDueDateEscalation(ifMatch, body);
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

  /** Report Center settings (10000, R1-1): delivery-log retention, snapshot retention, default format and mail language. */
  @Get('reports-config')
  async reportsConfig(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.reportsConfig();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('reports-config')
  async setReportsConfig(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setReportsConfig(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Company-contact notices (10000, R1-1, #852): OFF by default; notice only, no figures, no file. */
  @Get('reports-company-contacts')
  async reportsCompanyContacts(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.reportsCompanyContacts();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('reports-company-contacts')
  async setReportsCompanyContacts(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setReportsCompanyContacts(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('notifications-module')
  async setNotificationsModule(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setNotificationsModule(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
  /** m209 (migration 10602): the committee policy link report settings (review cadence, change notice, mobile); System Admin only. */
  @Get('committee-policy-links')
  async committeePolicyLinks(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.committeePolicyLinks();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('committee-policy-links')
  async setCommitteePolicyLinks(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setCommitteePolicyLinks(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** m205 (migration 10602): the multi-project layer settings (mobile, link notice); System Admin only. */
  @Get('project-register-links')
  async projectRegisterLinks(@Res({ passthrough: true }) res: Response) {
    const r = await this.screens.projectRegisterLinks();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('project-register-links')
  async setProjectRegisterLinks(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.screens.setProjectRegisterLinks(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
