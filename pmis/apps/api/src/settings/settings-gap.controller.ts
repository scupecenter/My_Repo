import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import type { Response } from 'express';
import { contentVersion, etagHeader } from '../common/etag';
import { SettingsGapService } from './settings-gap.service';

/**
 * Settings > Data > Other settings (contract tag `settings`): GET /settings/gap-settings (System Admin or a delegate of `admin.settings`
 * view) and one PUT per card (`admin.settings` edit for all regions plus a reason; the two versioned cards also take If-Match).
 * drafts.retention_days, calc.gate_lock_exempt_tasks, calc.milestone_ge_gate and dashboard.health_approved_factors live on the System values screen.
 * Bodies are closed; the write goes through the audited doors of migration 4003.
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

  @Put('gap-settings/manual-items-roles')
  async manualItemsRoles(@Body() body: unknown) {
    return this.svc.setStringList('manual_items_roles', body);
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

  @Put('gap-settings/calc-timezone')
  async calcTimezone(@Body() body: unknown) {
    return this.svc.setCalcTimezone(body);
  }

  @Put('gap-settings/exclude-overrides')
  async excludeOverrides(@Body() body: unknown) {
    return this.svc.setExcludeOverrides(body);
  }

  /** 4004: the export download lifetime and the per-sender mail cap (owner decision 2026-12-04): a step-up on top of the admin.settings edit. */
  @Put('gap-settings/export-link-days')
  async exportLinkDays(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setKnob('export_link_days', auth, body);
  }

  @Put('gap-settings/address-send-cap')
  async addressSendCap(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setKnob('address_send_per_hour', auth, body);
  }

  /** The audit-visibility keys (owner decision 2026-12-04): a step-up on top of the admin.settings edit. */
  @Put('gap-settings/audit-entity-modules')
  async auditEntityModules(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setAuditEntityModules(auth, body);
  }

  @Put('gap-settings/audit-full-reader-roles')
  async auditFullReaderRoles(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setAuditList('audit_full_reader_roles', auth, body);
  }

  @Put('gap-settings/audit-team-lead-roles')
  async auditTeamLeadRoles(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setAuditList('audit_team_lead_roles', auth, body);
  }

  @Put('gap-settings/om-team-assigned')
  async omTeamAssigned(@Body() body: unknown) {
    return this.svc.setOmTeamAssigned(body);
  }
}
