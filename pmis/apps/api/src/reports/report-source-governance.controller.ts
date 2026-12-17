import { Body, Controller, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ReportSourceGovernanceService } from './report-source-governance.service';

/**
 * C1-14 (migration 10321): source index governance — freshness, quality,
 * certified reports, lineage. The session guard is global; the database
 * doors check the System Admin right (settings, quality) and reports.certify
 * (grant/revoke). The index itself filters to the caller's visible sources
 * (the R1-2 index passes `keys`); the lineage builder prunes the rest.
 */
@Controller('reports/source-index')
export class ReportSourceGovernanceController {
  constructor(private readonly svc: ReportSourceGovernanceService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  @Get()
  index(@Query('keys') keys?: string) {
    return this.svc.index(keys);
  }

  @Post('certifications/expire-check')
  expireCheck() {
    return this.svc.expireCheck();
  }

  @Get('certifications/:reportKey')
  getCertification(@Param('reportKey') reportKey: string) {
    return this.svc.getCertification(reportKey);
  }

  @Post('certifications/:reportKey/request')
  requestCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.requestCertification(reportKey, body);
  }

  @Post('certifications/:reportKey/grant')
  grantCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.grantCertification(reportKey, body);
  }

  @Post('certifications/:reportKey/revoke')
  revokeCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.revokeCertification(reportKey, body);
  }

  @Get('lineage/:reportKey')
  lineage(@Param('reportKey') reportKey: string, @Query('visible') visible?: string) {
    return this.svc.lineage(reportKey, visible);
  }

  @Post('lineage/:reportKey/snapshot')
  saveLineageSnapshot(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.saveLineageSnapshot(reportKey, body);
  }

  /** Governance settings (11711): versioning, approval, quality monitor. */
  @Get('governance/settings')
  governanceSettings() { return this.svc.governanceSettings(); }

  @Put('governance/settings')
  saveGovernanceSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveGovernanceSettings(ifMatch, body);
  }

  /** Definition versions and the approval workflow (11711). */
  @Get('versions/:reportKey')
  listVersions(@Param('reportKey') reportKey: string) { return this.svc.listVersions(reportKey); }

  @Post('versions/:reportKey')
  createVersion(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.createVersion(reportKey, body);
  }

  @Get('versions/:reportKey/diff')
  diffVersions(@Param('reportKey') reportKey: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.diffVersions(reportKey, from, to);
  }

  @Post('versions/:reportKey/rollback')
  rollbackVersion(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.rollbackVersion(reportKey, body);
  }

  @Post('version/:id/submit')
  submitVersion(@Param('id') id: string) { return this.svc.submitVersion(id); }

  @Post('version/:id/approve')
  approveVersion(@Param('id') id: string, @Body() body: unknown) { return this.svc.decideVersion(id, true, body); }

  @Post('version/:id/reject')
  rejectVersion(@Param('id') id: string, @Body() body: unknown) { return this.svc.decideVersion(id, false, body); }

  /** Quality monitor (11711): history, trend and alerts per source. */
  @Get('quality-monitor')
  qualityMonitor(@Query('days') days?: string) { return this.svc.qualityMonitor(days); }

  @Post(':sourceKey/refresh')
  refresh(@Param('sourceKey') sourceKey: string) {
    return this.svc.refresh(sourceKey);
  }

  @Post(':sourceKey/quality')
  setQuality(@Param('sourceKey') sourceKey: string, @Body() body: unknown) {
    return this.svc.setQuality(sourceKey, body);
  }
}
