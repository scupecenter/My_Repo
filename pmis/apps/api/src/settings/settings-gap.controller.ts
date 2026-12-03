import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { contentVersion, etagHeader } from '../common/etag';
import { SettingsGapService } from './settings-gap.service';

/**
 * Settings > Data > Other settings (contract tag `settings`): GET /settings/gap-settings (System Admin or a delegate of `admin.settings`
 * view) and one PUT per card (`admin.settings` edit for all regions plus a reason; the two versioned cards also take If-Match).
 * Bodies are closed; the write goes through the audited doors of migration 3990.
 */
@Controller('settings')
export class SettingsGapController {
  constructor(private readonly svc: SettingsGapService) {}

  @Get('gap-settings')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(contentVersion(r)));
    return r;
  }

  @Put('gap-settings/approval-digest')
  async approvalDigest(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setApprovalDigest(ifMatch, body);
  }

  @Put('gap-settings/gate-lock-exempt-tasks')
  async gateLockExemptTasks(@Body() body: unknown) {
    return this.svc.setStringList('gate_lock_exempt_tasks', body);
  }

  @Put('gap-settings/milestone-ge-gate')
  async milestoneGeGate(@Body() body: unknown) {
    return this.svc.setStringList('milestone_ge_gate', body);
  }

  @Put('gap-settings/health-approved-factors')
  async healthApprovedFactors(@Body() body: unknown) {
    return this.svc.setStringList('health_approved_factors', body);
  }

  @Put('gap-settings/manual-items-roles')
  async manualItemsRoles(@Body() body: unknown) {
    return this.svc.setStringList('manual_items_roles', body);
  }

  @Put('gap-settings/drafts-retention')
  async draftsRetention(@Body() body: unknown) {
    return this.svc.setDraftsRetention(body);
  }

  @Put('gap-settings/form-blank-rows')
  async formBlankRows(@Body() body: unknown) {
    return this.svc.setFormBlankRows(body);
  }

  @Put('gap-settings/master-order-status')
  async masterOrderStatus(@Body() body: unknown) {
    return this.svc.setMasterOrderStatus(body);
  }

  @Put('gap-settings/trip-settings')
  async tripSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setTripSettings(ifMatch, body);
  }

  @Put('gap-settings/om-team-assigned')
  async omTeamAssigned(@Body() body: unknown) {
    return this.svc.setOmTeamAssigned(body);
  }
}
